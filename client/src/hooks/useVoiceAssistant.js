import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { voiceApi, integrationApi } from '../services/api.js';
import { initialVoiceState, voiceReducer } from '../utils/voiceMachine.js';
import { speak, stopSpeaking, speechSupport, micErrorText } from '../utils/speech.js';
import { pickRecognizer, speakServer, serverSpeechSupported } from '../utils/serverSpeech.js';
import { addDraft, listDrafts, removeDraft } from '../utils/drafts.js';
import { useAuth } from '../context/AuthContext.jsx';

const RETRYABLE_CONFIRM = ['EXTRA_CONFIRM_REQUIRED', 'DUPLICATE_WARNING', 'STEP_UP_REQUIRED', 'STEP_UP_FAILED'];

export function useVoiceAssistant({ onExecuted } = {}) {
  const { settings } = useAuth();
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(voiceReducer, initialVoiceState);
  const [history, setHistory] = useState([]);
  const [lang, setLang] = useState(settings.language);
  const [rate, setRate] = useState(settings.speechRate);
  const [muted, setMuted] = useState(!settings.spokenReplies);
  const [handsFree, setHandsFree] = useState(false); // off by default, even if saved on in settings: user opts in per session
  const [drafts, setDrafts] = useState(listDrafts);

  // What the server can do for us: 'server' only when real AWS Transcribe/Polly are enabled; otherwise the browser's own speech.
  const caps = useRef({ stt: 'browser', tts: 'browser' });
  useEffect(() => { integrationApi.capabilities().then((c) => { caps.current = c; }).catch(() => {}); }, []);

  const sessionId = useRef(crypto.randomUUID());
  const rec = useRef(null);
  const lastReply = useRef('');
  const live = useRef({});
  live.current = { lang, rate, muted, handsFree, voiceName: settings.voiceName, status: state.status };

  const push = (role, text) => text && setHistory((h) => [...h.slice(-30), { id: crypto.randomUUID(), role, text, at: new Date().toISOString() }]);

  const say = useCallback((text, onEnd) => {
    lastReply.current = text;
    const { muted: m, lang: l, rate: r, voiceName } = live.current;
    const server = caps.current.tts === 'server';
    if (m || (!speechSupport.synthesis && !server)) { onEnd?.(); return; }
    const browser = () => (speechSupport.synthesis ? speak(text, { lang: l, rate: r, voiceName, onEnd }) : onEnd?.());
    if (server) speakServer(text, { lang: l, onEnd, onFail: browser }); // Polly; falls back to the browser voice if the service is unavailable
    else browser();
  }, []);

  const startListening = useCallback((skipGreeting = false) => {
    if (!speechSupport.recognition && !(caps.current.stt === 'server' && serverSpeechSupported())) { dispatch({ type: 'RECOGNITION_FAILED', code: 'unsupported', text: t('voice.unsupported') }); return; }
    rec.current?.abort();
    stopSpeaking();
    const begin = () => {
      dispatch({ type: 'MIC_START' });
      const picked = pickRecognizer(caps.current, {
        lang: live.current.lang,
        onInterim: (text) => dispatch({ type: 'INTERIM', text }),
        onFinal: (text, confidence) => submitRef.current(text, { inputMode: 'voice', asrConfidence: typeof confidence === 'number' ? confidence : undefined, asrSource: picked.source }),
        onFail: (code) => {
          // the server speech service is unavailable (not configured / throttled / down): use the browser recogniser instead
          if (code === 'server-unavailable' && speechSupport.recognition) { caps.current = { ...caps.current, stt: 'browser' }; startListening(true); return; }
          dispatch({ type: 'RECOGNITION_FAILED', code, text: code === 'budget' ? t('integrations.budgetReached') : micErrorText(code, t) });
        },
      });
      rec.current = picked.recognizer;
      try { rec.current.start(); } catch { dispatch({ type: 'RECOGNITION_FAILED', code: 'start', text: t('voice.noSpeech') }); }
    };
    const idleish = ['idle', 'completed', 'error'].includes(live.current.status);
    if (!skipGreeting && idleish && !live.current.muted) { dispatch({ type: 'MIC_START' }); say(t('voice.greeting'), begin); } else begin();
  }, [say, t]);

  const reply = useCallback((data) => {
    dispatch({ type: 'RESULT', data });
    push('assistant', data.message);
    const stop = data.data?.stop;
    if (stop) setHandsFree(false);
    say(data.message, () => { if (live.current.handsFree && !stop) startListening(true); });
  }, [say, startListening]);

  const stateRef = useRef(state);
  stateRef.current = state; // latest state for callbacks that must not re-create on every render
  const submit = useCallback(async (text, extra = {}) => {
    const clean = text.trim();
    if (!clean && !extra.selection) return;
    dispatch({ type: 'SUBMIT', text: clean || extra.label || '' });
    push('user', clean || extra.label);
    const idempotencyKey = extra.idempotencyKey || crypto.randomUUID();
    try {
      const data = await voiceApi.understand({ text: clean, sessionId: sessionId.current, language: live.current.lang, idempotencyKey: extra.selection ? undefined : idempotencyKey, selection: extra.selection, inputMode: extra.inputMode || 'text', asrConfidence: extra.asrConfidence, asrSource: extra.asrSource, expectedPayloadHash: stateRef.current.awaiting?.pending?.payloadHash || undefined });
      reply(data);
    } catch (e) {
      if (e.network || !navigator.onLine) {
        addDraft(clean, { idempotencyKey });
        setDrafts(listDrafts());
        dispatch({ type: 'OFFLINE_DRAFT', text: t('voice.offlineDraft') });
        push('assistant', t('voice.offlineDraft'));
      } else {
        dispatch({ type: 'RESULT', data: { state: 'error', message: e.message, data: { code: e.code } } });
        push('assistant', e.message);
      }
    }
  }, [reply, t]);
  const submitRef = useRef(submit);
  submitRef.current = submit;

  const stopListening = useCallback(() => { rec.current?.abort(); dispatch({ type: 'MIC_STOP' }); }, []);

  const confirm = useCallback(async ({ confirmAmount, acknowledgeDuplicate, stepUpPassword } = {}) => {
    const pending = state.awaiting?.pending;
    if (!pending) return;
    dispatch({ type: 'CONFIRM_START' });
    try {
      const out = await voiceApi.confirm({ pendingActionId: pending.id, payloadHash: pending.payloadHash || undefined, stepUpPassword: stepUpPassword || undefined, confirmAmount: confirmAmount || undefined, acknowledgeDuplicate: acknowledgeDuplicate || undefined });
      dispatch({ type: 'CONFIRM_DONE', message: out.message, data: out.result });
      push('assistant', out.message);
      say(out.message, () => { if (live.current.handsFree) startListening(true); });
      onExecuted?.(out);
    } catch (e) {
      dispatch({ type: 'CONFIRM_FAILED', keepCard: RETRYABLE_CONFIRM.includes(e.code), code: e.code, text: e.message });
      push('assistant', e.message);
      say(e.message);
    }
  }, [state.awaiting, say, onExecuted, startListening]);

  const cancel = useCallback(async () => {
    const pending = state.awaiting?.pending;
    try { if (pending) await voiceApi.cancel(pending.id); } catch { /* already expired / done: nothing to cancel */ }
    const msg = t('voice.cancelBtn');
    dispatch({ type: 'CANCELLED', message: msg });
    push('assistant', msg);
  }, [state.awaiting, t]);

  const edit = useCallback(async (patch) => {
    const pending = state.awaiting?.pending;
    const updated = await voiceApi.edit(pending.id, patch);
    dispatch({ type: 'PENDING_UPDATED', pending: updated });
    say(updated.summary);
    return updated;
  }, [state.awaiting, say]);

  const choose = useCallback((choice) => submit('', choice.createNew ? { selection: { createNew: true }, label: t('voice.createNew') } : { selection: { id: choice.id }, label: choice.name }), [submit, t]);
  const repeat = useCallback(() => lastReply.current && say(lastReply.current), [say]);

  const sendDraft = useCallback(async (d) => { removeDraft(d.id); setDrafts(listDrafts()); await submit(d.text, { idempotencyKey: d.idempotencyKey }); }, [submit]);
  const discardDraft = useCallback((d) => { removeDraft(d.id); setDrafts(listDrafts()); }, []);

  // Pending actions expire (server: 2 minutes): show it, never leave a stale card on screen.
  const expiresAt = state.awaiting?.pending?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return undefined;
    const ms = new Date(expiresAt).getTime() - Date.now();
    const id = setTimeout(() => dispatch({ type: 'EXPIRED', text: t('voice.expired') }), Math.max(ms, 0));
    return () => clearTimeout(id);
  }, [expiresAt, t]);

  useEffect(() => () => { rec.current?.abort(); stopSpeaking(); }, []);

  return {
    state, history, lang, setLang, rate, setRate, muted, setMuted: (m) => { setMuted(m); if (m) stopSpeaking(); }, handsFree, setHandsFree, drafts,
    supported: speechSupport, say, startListening, stopListening, submit, confirm, cancel, edit, choose, repeat, sendDraft, discardDraft,
    reset: () => dispatch({ type: 'RESET' }),
  };
}
