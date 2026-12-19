// Layer 1: deterministic Hindi / Hinglish / English normalizer. No LLM here.
import { devDigitsToAscii, romanizeDevanagari, hasDevanagari } from './devanagari.js';
import {
  istStartOfDay, addDays, istStartOfWeek, istStartOfMonth, istStartOfNextMonth, istStartOfPrevMonth, istYmd,
} from '../utils/time.js';

const SMALL = {
  zero: 0, ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5,
  chhe: 6, chhah: 6, che: 6, chah: 6, six: 6, saat: 7, seven: 7, aath: 8, ath: 8, eight: 8, nau: 9, nine: 9,
  das: 10, ten: 10, gyarah: 11, eleven: 11, barah: 12, twelve: 12, terah: 13, thirteen: 13, chaudah: 14,
  fourteen: 14, pandrah: 15, fifteen: 15, solah: 16, sixteen: 16, satrah: 17, seventeen: 17, atharah: 18,
  eighteen: 18, unnis: 19, nineteen: 19, bees: 20, twenty: 20, ikkis: 21, baais: 22, teis: 23, chaubis: 24,
  pachis: 25, pacchis: 25, chhabbis: 26, sattais: 27, atthais: 28, untis: 29, tees: 30, thirty: 30, chalis: 40,
  forty: 40, paintalis: 45, pachas: 50, fifty: 50, saath: 60, sixty: 60, sattar: 70, seventy: 70, pachattar: 75,
  assi: 80, eighty: 80, nabbe: 90, ninety: 90, pachanve: 95,
};
const MULT = { sau: 100, hundred: 100, hazaar: 1000, hazar: 1000, thousand: 1000, lakh: 100000, lac: 100000, lakhs: 100000, lacs: 100000 };
const FRAC = { dedh: 1.5, dhai: 2.5, dhaai: 2.5, sava: 1.25, savaa: 1.25 };
const FRAC_ADJ = { saadhe: 0.5, sadhe: 0.5, paune: -0.25, paune_: -0.25 };

const UNIT_MAP = {
  kg: 'kg', kilo: 'kg', kgs: 'kg', kilogram: 'kg', kilograms: 'kg',
  gram: 'g', grams: 'g', gm: 'g', gms: 'g',
  litre: 'l', liter: 'l', litres: 'l', liters: 'l', ltr: 'l', lit: 'l',
  packet: 'packet', packets: 'packet', pkt: 'packet', pack: 'packet',
  piece: 'piece', pieces: 'piece', pcs: 'piece', pc: 'piece', nag: 'piece',
  dozen: 'dozen', darjan: 'dozen', darjen: 'dozen',
  bori: 'bori', boree: 'bori', peti: 'peti', pethi: 'peti',
  bottle: 'bottle', botal: 'bottle',
};

const HINGLISH_MARKERS = /\b(aaj|kal|parso|ko|ne|ka|ki|ke|rupaye|udhaar|kharcha|batao|hai|hain|kitna|kitni|diya|diye|hua|hui|haan|nahi|karo|kar|wapas|bechi|bik|aaye|bacha|bachi|hisaab)\b/;

const isNumTok = (t) => /^\d+(\.\d+)?$/.test(t);

function parseAt(tokens, i) {
  let total = 0;
  let cur = 0;
  let j = i;
  let any = false;
  let lastWasMult = false;
  let prevSmall = null;

  while (j < tokens.length) {
    const t = tokens[j];
    const startOk = j === i || lastWasMult;

    if (isNumTok(t) || SMALL[t] !== undefined) {
      const v = isNumTok(t) ? parseFloat(t) : SMALL[t];
      const joinsTens = prevSmall !== null && prevSmall >= 20 && prevSmall % 10 === 0 && v < 10 && !isNumTok(t);
      if (!(startOk || joinsTens)) break;
      cur += v;
      prevSmall = v;
      any = true;
      lastWasMult = false;
      j++;
      continue;
    }
    if (FRAC[t] !== undefined || FRAC_ADJ[t] !== undefined) {
      if (!startOk) break;
      let base;
      let consumed = 1;
      if (FRAC[t] !== undefined) base = FRAC[t];
      else {
        const nx = tokens[j + 1];
        if (nx === undefined || !(isNumTok(nx) || SMALL[nx] !== undefined)) break;
        const v = isNumTok(nx) ? parseFloat(nx) : SMALL[nx];
        base = v + FRAC_ADJ[t];
        consumed = 2;
      }
      j += consumed;
      const m = MULT[tokens[j]];
      if (m) {
        if (m === 100) cur += base * 100;
        else total += base * m;
        j++;
        lastWasMult = true;
      } else {
        cur += base;
        lastWasMult = false;
      }
      prevSmall = null;
      any = true;
      continue;
    }
    if (MULT[t] !== undefined) {
      const m = MULT[t];
      if (!any) {
        // standalone "sau rupaye" / "hazaar rupaye"
        cur = 1;
        any = true;
      }
      if (m === 100) cur = (cur || 1) * 100;
      else {
        total += (cur || 1) * m;
        cur = 0;
      }
      lastWasMult = true;
      prevSmall = null;
      j++;
      continue;
    }
    break;
  }
  if (!any) return null;
  return { value: Math.round((total + cur) * 100) / 100, next: j };
}

export function parseNumbers(tokens) {
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    const r = parseAt(tokens, i);
    if (r && r.next > i) {
      // "kar do" / "de do" / "le lo": the "do" is a verb here, not the number 2
      if (r.next - i === 1 && tokens[i] === 'do' && ['kar', 'de', 'le', 'ke', 'kijiye', 'dijiye'].includes(tokens[i - 1])) {
        i = r.next;
        continue;
      }
      const nearRs = tokens[r.next] === 'rs' || tokens[i - 1] === 'rs';
      const nextTok = tokens[r.next];
      const unit = UNIT_MAP[nextTok] || (nextTok === 'quantity' || nextTok === 'qty' ? 'qty' : null);
      out.push({ value: r.value, start: i, end: r.next, text: tokens.slice(i, r.next).join(' '), nearRs, unit });
      i = r.next;
    } else i++;
  }
  return out;
}

export function resolveDates(text, now = new Date()) {
  const has = (re) => re.test(text);
  const today = istStartOfDay(now);
  const day = (n) => istYmd(addDays(today, n));
  const range = (key, from, to) => ({ key, from, to });

  let date = null;
  let rng = null;

  if (has(/\b(pichle|pichhle|last) (hafte|hafta|week)\b/)) {
    const w = istStartOfWeek(now);
    rng = range('last_week', addDays(w, -7), w);
  } else if (has(/\b(is|iss|this|isi) (hafte|hafta|week)\b/)) {
    rng = range('this_week', istStartOfWeek(now), addDays(today, 1));
  } else if (has(/\b(pichle|pichhle|last) (mahine|mahina|month)\b/)) {
    rng = range('last_month', istStartOfPrevMonth(now), istStartOfMonth(now));
  } else if (has(/\b(is|iss|this|isi) (mahine|mahina|month)\b/)) {
    rng = range('this_month', istStartOfMonth(now), istStartOfNextMonth(now));
  } else if (has(/\bparso\b|\bday before yesterday\b/)) {
    date = day(-2);
  } else if (has(/\bkal\b|\byesterday\b/)) {
    date = day(-1); // in a shop context "kal ki sale" means yesterday
  } else if (has(/\baaj\b|\btoday\b/)) {
    date = day(0);
  }
  return { date, range: rng };
}

export function detectUnits(tokens) {
  const found = [];
  for (const t of tokens) if (UNIT_MAP[t] && !found.includes(UNIT_MAP[t])) found.push(UNIT_MAP[t]);
  return found;
}

export const canonicalUnit = (u) => (u ? UNIT_MAP[String(u).toLowerCase()] || String(u).toLowerCase() : null);

export function guessLanguage(original, normalized) {
  if (hasDevanagari(original)) return 'hi';
  return HINGLISH_MARKERS.test(normalized) ? 'hinglish' : 'en';
}

export function normalizeText(input, now = new Date()) {
  const original = String(input ?? '').trim();
  let s = devDigitsToAscii(original);
  s = romanizeDevanagari(s).toLowerCase();
  s = s.replace(/₹/g, ' rs ');
  s = s.replace(/(\d),(?=\d)/g, '$1'); // 1,500 -> 1500 ; 1,23,456 -> 123456
  s = s.replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2');
  s = s.replace(/\b(rs\.?|rupees?|rupaye|rupaiye|rupay|rupiya|rupaya|inr)\b/g, ' rs ');
  s = s.replace(/\bpichhle\b/g, 'pichle').replace(/\biss\b/g, 'is');
  s = s.replace(/(?<!\d)\.|\.(?!\d)/g, ' ').replace(/[^a-z0-9.\s]/g, ' ').replace(/\s+/g, ' ').trim();

  const tokens = s ? s.split(' ') : [];
  const numbers = parseNumbers(tokens);
  const dates = resolveDates(s, now);
  const units = detectUnits(tokens);

  return {
    original,
    normalized: s,
    tokens,
    numbers,
    numberValues: [...new Set(numbers.map((n) => n.value))],
    dates,
    units,
    language: guessLanguage(original, s),
  };
}
