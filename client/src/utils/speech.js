// Thin wrappers over the browser Web Speech API. Availability and accuracy vary by browser/device/noise.
const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export const speechSupport = {
  recognition: Boolean(SR),
  synthesis: typeof window !== 'undefined' && 'speechSynthesis' in window,
};

export const recognitionLocale = (lang) => (lang === 'en' ? 'en-IN' : 'hi-IN'); // Hinglish is best recognised by the hi-IN model

const SILENCE_MS = 9000;

export function createRecognizer({ lang, onInterim, onFinal, onFail }) {
  if (!SR) return null;
  const rec = new SR();
  rec.lang = recognitionLocale(lang);
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let gotFinal = false;
  let failed = false;
  let timer = null;
  const clear = () => timer && clearTimeout(timer);

  rec.onstart = () => { timer = setTimeout(() => rec.abort(), SILENCE_MS); }; // silence timeout
  rec.onresult = (e) => {
    clear();
    timer = setTimeout(() => rec.stop(), SILENCE_MS);
    let interim = '';
    let final = '';
    let confidence = 1;
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const alt = e.results[i][0];
      if (e.results[i].isFinal) {
        final += alt.transcript;
        // Some browsers report 0 / nothing. That means "unknown", never "perfect": the server then fails closed to a tap.
        const c = alt.confidence;
        confidence = typeof c === 'number' && Number.isFinite(c) && c > 0 ? Math.min(confidence, c) : null;
      } else interim += alt.transcript;
    }
    if (interim) onInterim?.(interim);
    if (final.trim()) { gotFinal = true; clear(); onFinal?.(final.trim(), confidence); }
  };
  rec.onerror = (e) => {
    failed = true;
    clear();
    if (e.error === 'aborted') { failed = false; return; }
    onFail?.(e.error);
  };
  rec.onend = () => {
    clear();
    if (!gotFinal && !failed) onFail?.('no-speech');
  };
  return { start: () => rec.start(), stop: () => rec.stop(), abort: () => { failed = false; gotFinal = true; clear(); try { rec.abort(); } catch { /* ignore */ } } };
}

export function listVoices() {
  return speechSupport.synthesis ? window.speechSynthesis.getVoices() : [];
}

export function speak(text, { lang = 'hinglish', rate = 1, voiceName = null, onEnd } = {}) {
  if (!speechSupport.synthesis || !text) { onEnd?.(); return; }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const locale = lang === 'en' ? 'en-IN' : 'hi-IN';
  u.lang = locale;
  u.rate = rate;
  const voices = listVoices();
  const chosen = (voiceName && voices.find((v) => v.name === voiceName)) || voices.find((v) => v.lang === locale) || voices.find((v) => v.lang.startsWith(locale.slice(0, 2)));
  if (chosen) u.voice = chosen;
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  window.speechSynthesis.speak(u);
}

let extraStop = null; // set by serverSpeech.js so that barge-in also stops Polly audio
export const registerStopHook = (fn) => { extraStop = fn; };
export const stopSpeaking = () => { extraStop?.(); return speechSupport.synthesis && window.speechSynthesis.cancel(); };

export const micErrorText = (code, t) =>
  code === 'not-allowed' || code === 'service-not-allowed' ? t('voice.micDenied') : code === 'no-speech' || code === 'audio-capture' ? t('voice.noSpeech') : code === 'network' ? 'Speech service se connection nahi ho paya.' : t('voice.noSpeech');
