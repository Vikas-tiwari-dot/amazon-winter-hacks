// Server-assisted speech (Amazon Transcribe for hearing, Amazon Polly for speaking), used ONLY when the server reports that
// real AWS providers are enabled. Otherwise the browser's own speech API keeps working exactly as before.
import { voiceApi } from '../services/api.js';
import { rms, toTranscribePcm, seconds } from './pcm.js';
import { createRecognizer, registerStopHook } from './speech.js';

const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
export const serverSpeechSupported = () => Boolean(AC && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia);
const locale = (lang) => (lang === 'en' ? 'en-IN' : 'hi-IN');

// Same interface as createRecognizer: { start, stop, abort }. Records one utterance with a simple energy VAD, uploads 16 kHz PCM,
// shows partial transcripts as they stream back, and reports the recognition confidence (null/undefined = unknown).
export function createServerRecognizer({ lang, onInterim, onFinal, onFail, silenceMs = 1100, maxMs = 12000, noSpeechMs = 7000, threshold = 0.015 }) {
  let stream; let ctx; let proc; let src; let mute; let timer; let finished = false; let speaking = false; let lastVoice = 0; let started = 0;
  let pre = []; let chunks = [];
  const cleanup = () => {
    clearTimeout(timer);
    try { proc?.disconnect(); src?.disconnect(); mute?.disconnect(); } catch { /* ignore */ }
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
  };
  const fail = (code) => { if (finished) return; finished = true; cleanup(); onFail?.(code); };
  async function finish() {
    if (finished) return; finished = true; const rate = ctx?.sampleRate || 48000; cleanup();
    if (!speaking) { onFail?.('no-speech'); return; }
    try {
      const pcm = toTranscribePcm(chunks, rate);
      if (seconds(pcm) < 0.2) { onFail?.('no-speech'); return; }
      const out = await voiceApi.transcribe(pcm, { lang: locale(lang), onPartial: onInterim });
      if (!out.text) { onFail?.('no-speech'); return; }
      onFinal?.(out.text, typeof out.confidence === 'number' ? out.confidence : undefined);
    } catch (e) {
      const c = e.code || '';
      onFail?.(c === 'STT_EMPTY' ? 'no-speech' : c === 'AI_BUDGET_EXCEEDED' ? 'budget' : /^STT_/.test(c) || /^HTTP_5/.test(c) ? 'server-unavailable' : 'network');
    }
  }
  return {
    async start() {
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
      catch (e) { fail(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'not-allowed' : 'audio-capture'); return; }
      ctx = new AC(); src = ctx.createMediaStreamSource(stream); proc = ctx.createScriptProcessor(4096, 1, 1); mute = ctx.createGain(); mute.gain.value = 0;
      started = performance.now();
      proc.onaudioprocess = (e) => {
        if (finished) return;
        const data = new Float32Array(e.inputBuffer.getChannelData(0)); const now = performance.now();
        if (rms(data) > threshold) { if (!speaking) { speaking = true; chunks = [...pre]; } lastVoice = now; }
        if (speaking) chunks.push(data); else { pre.push(data); if (pre.length > 3) pre.shift(); } // keep a little audio from just before speech starts
        if ((speaking && now - lastVoice > silenceMs) || now - started > maxMs) finish();
      };
      src.connect(proc); proc.connect(mute); mute.connect(ctx.destination); // a connected graph is required for processing; the gain is 0 so nothing is played back
      timer = setTimeout(() => { if (!speaking) fail('no-speech'); }, noSpeechMs);
    },
    stop() { finish(); },
    abort() { finished = true; cleanup(); },
  };
}

// caps = { stt: 'server' | 'browser' }. Falls back to the browser recogniser whenever the server one is not usable.
export function pickRecognizer(caps, opts) {
  if (caps?.stt === 'server' && serverSpeechSupported()) return { recognizer: createServerRecognizer(opts), source: 'server' };
  return { recognizer: createRecognizer(opts), source: 'browser' };
}

let current = null;
export const stopServerAudio = () => { if (current) { current.pause(); current.src = ''; current = null; } };
registerStopHook(stopServerAudio);

// Plays Polly speech. On any failure `onFail` lets the caller fall back to the browser voice. Returns a handle with stop().
export async function speakServer(text, { lang = 'hinglish', onEnd, onFail } = {}) {
  stopServerAudio();
  try {
    const blob = await voiceApi.speak(text, locale(lang));
    const url = URL.createObjectURL(blob); const a = new Audio(url); current = a;
    const done = () => { URL.revokeObjectURL(url); if (current === a) current = null; };
    a.onended = () => { done(); onEnd?.(); };
    a.onerror = () => { done(); onFail ? onFail() : onEnd?.(); };
    await a.play();
  } catch { if (onFail) onFail(); else onEnd?.(); }
}
