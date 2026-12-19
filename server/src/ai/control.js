// Deterministic detection of control utterances (confirm / reject / undo / ...).
// The LLM is never allowed to decide whether money gets written.
import { normalizeText } from './normalizer.js';

const CONFIRM_PHRASES = [
  'haan ji', 'ji haan', 'theek hai', 'thik hai', 'sahi hai', 'kar do', 'kar de', 'kardo', 'bilkul', 'haan', 'han', 'haa',
  'ha', 'ji', 'theek', 'thik', 'sahi', 'karo', 'yes', 'yeah', 'yep', 'confirm', 'okay', 'ok', 'done', 'correct', 'sure',
].sort((a, b) => b.length - a.length);

const REJECT_WORDS = ['nahi', 'nahin', 'nahii', 'mat', 'cancel', 'ruko', 'rukiye', 'galat', 'no', 'nope', 'na'];

export function detectControl(norm, { hasPending = false } = {}) {
  const t = norm.normalized;
  const tokens = norm.tokens;
  if (!t) return { type: null };

  if (/\bundo\b/.test(t) || (/\b(pichla|pichli|last)\b/.test(t) && /\b(hatao|hata|undo|wapas|cancel|delete)\b/.test(t))) {
    return { type: 'UNDO' };
  }
  if (tokens.length <= 4 && /\b(dobara|repeat|phir se|fir se|once again|dubara)\b/.test(t) && /\b(bolo|bol|repeat|sunao|batao|again)\b|^dobara$/.test(t)) {
    return { type: 'REPEAT' };
  }
  if (tokens.length <= 4 && /\b(madad|help|sahayata)\b/.test(t)) return { type: 'HELP' };
  if (tokens.length <= 3 && (t === 'bas' || t === 'band karo' || t === 'stop' || t === 'bas karo' || t === 'band kar do')) {
    return { type: 'STOP' };
  }

  const hasReject = tokens.some((w) => REJECT_WORDS.includes(w)) || /\bmat karo\b/.test(t) || /\bgalat hai\b/.test(t);
  if (hasReject && tokens.length <= 6) {
    const nums = norm.numbers.filter((n) => n.value > 0);
    if (hasPending && nums.length === 1 && /\b(nahi|nahin|no|na|galat)\b/.test(t)) {
      return { type: 'EDIT_AMOUNT', amount: nums[0].value };
    }
    if (tokens.length <= 4) return { type: 'REJECT' };
  }

  // CONFIRM only when the whole utterance is made of confirm words.
  let rest = ` ${t} `;
  let removed = 0;
  for (const p of CONFIRM_PHRASES) {
    const re = new RegExp(`\\b${p}\\b`, 'g');
    const before = rest;
    rest = rest.replace(re, ' ');
    if (rest !== before) removed++;
  }
  if (removed > 0 && rest.replace(/\s+/g, '') === '') return { type: 'CONFIRM' };

  return { type: null };
}

export const isConfirmText = (text) => detectControl(normalizeText(text)).type === 'CONFIRM';
