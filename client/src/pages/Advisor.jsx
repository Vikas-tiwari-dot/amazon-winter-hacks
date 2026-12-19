import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, Mic, Send, Volume2, ShieldCheck } from 'lucide-react';
import { aiApi, integrationApi } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { Badge, Button, Card, ErrorBox, Input, PageHeader, SkeletonList } from '../components/ui.jsx';
import { pickRecognizer, speakServer } from '../utils/serverSpeech.js';
import { speak, speechSupport, stopSpeaking, micErrorText } from '../utils/speech.js';
import { fmtDateTime } from '../utils/format.js';

// Read-only AI advisor: every number in an answer comes from a verified query on this business's own data.
export default function Advisor() {
  const { t, i18n } = useTranslation();
  const lang = ['hi', 'en'].includes(i18n.language) ? i18n.language : 'hinglish';
  const { data: sugg } = useAsync(() => aiApi.suggestions(), [lang]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [thread, setThread] = useState([]); // [{ question, answer }]
  const [listening, setListening] = useState(false);
  const caps = useRef({ stt: 'browser', tts: 'browser' });
  const rec = useRef(null);
  useEffect(() => { integrationApi.capabilities().then((c) => { caps.current = c; }).catch(() => {}); return () => { rec.current?.abort(); stopSpeaking(); }; }, []);

  async function ask(text = q) {
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true); setError(null); setQ('');
    try { const answer = await aiApi.ask(question, lang); setThread((x) => [{ question, answer }, ...x]); }
    catch (e) { setError(e); }
    finally { setBusy(false); }
  }
  const sayIt = (text) => {
    const browser = () => speechSupport.synthesis && speak(text, { lang, rate: 1 });
    if (caps.current.tts === 'server') speakServer(text, { lang, onFail: browser }); else browser();
  };
  function mic() {
    if (listening) { rec.current?.stop(); return; }
    const { recognizer } = pickRecognizer(caps.current, {
      lang, onInterim: setQ,
      onFinal: (text) => { setListening(false); setQ(text); ask(text); },
      onFail: (code) => { setListening(false); setError(new Error(micErrorText(code, t))); },
    });
    rec.current = recognizer; setListening(true); setError(null);
    try { recognizer.start(); } catch { setListening(false); }
  }

  return (
    <div>
      <PageHeader title={t('advisor.title')} subtitle={t('advisor.subtitle')} />
      <Card className="mb-3">
        <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="flex gap-2" aria-label={t('advisor.ask')}>
          <Input aria-label={t('advisor.placeholder')} placeholder={t('advisor.placeholder')} value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} />
          <Button type="button" variant="secondary" onClick={mic} aria-pressed={listening} aria-label={t('advisor.mic')} title={t('advisor.mic')}><Mic size={18} aria-hidden="true" /></Button>
          <Button type="submit" loading={busy} disabled={!q.trim()} aria-label={t('advisor.ask')}><Send size={16} aria-hidden="true" /><span className="hidden sm:inline">{t('advisor.ask')}</span></Button>
        </form>
        {listening && <p role="status" className="text-sm text-brand-700 mt-2">{t('advisor.listening')}</p>}
        <p className="text-xs text-slate-500 mt-2 flex items-center gap-1"><ShieldCheck size={14} aria-hidden="true" />{t('advisor.readOnly')}</p>
      </Card>

      {!thread.length && !busy && (
        <Card className="mb-3">
          <p className="text-sm font-semibold text-ink-900 mb-2">{t('advisor.suggestions')}</p>
          <div className="flex flex-wrap gap-2">{(sugg?.questions || []).map((s) => <button key={s} type="button" onClick={() => ask(s)} className="rounded-full bg-white/80 hover:bg-white px-3 py-1.5 text-sm text-ink-900 border border-white/70">{s}</button>)}</div>
          {!sugg && <SkeletonList n={2} />}
          <p className="text-sm text-slate-500 mt-3">{t('advisor.empty')}</p>
        </Card>
      )}
      {error && <ErrorBox error={error} onRetry={() => setError(null)} />}
      {busy && <Card className="mb-3" role="status"><span className="text-sm text-slate-600">{t('advisor.asking')}</span></Card>}

      <div className="space-y-3" aria-live="polite">
        {thread.map(({ question, answer }, i) => (
          <Card key={`${i}-${question}`} data-testid="advisor-answer">
            <p className="text-xs text-slate-500 mb-1">{question}</p>
            <p className="text-ink-900 font-semibold flex items-start gap-2"><Bot size={18} className="mt-0.5 text-brand-600 shrink-0" aria-hidden="true" /><span>{answer.answer}</span></p>
            {answer.suggestions?.length > 0 && <div className="flex flex-wrap gap-2 mt-2">{answer.suggestions.slice(0, 3).map((s) => <button key={s} type="button" onClick={() => ask(s)} className="rounded-full bg-white/80 px-3 py-1 text-xs border border-white/70">{s}</button>)}</div>}
            <div className="flex flex-wrap items-center gap-2 mt-3">
              {answer.evidence?.length > 0 && <Badge tone="green">{t('advisor.verified')}</Badge>}
              {answer.evidence?.map((e) => <span key={e.tool} className="text-xs text-slate-500">{t('advisor.tool')}: {e.tool} · {e.rowCount} {t('advisor.rows')} · {t('advisor.asOf')} {fmtDateTime(e.asOf)}</span>)}
              {answer.grounded === false && <Badge tone="amber">{t('advisor.notGrounded')}</Badge>}
              <Button size="sm" variant="secondary" onClick={() => sayIt(answer.answer)} aria-label={t('advisor.speak')}><Volume2 size={14} aria-hidden="true" />{t('advisor.speak')}</Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
