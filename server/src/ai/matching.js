// Hindi-aware name matching for customers and products (exact -> normalized -> fuzzy/phonetic).
import { hasDevanagari, devToRoman, romanizeDevanagari } from './devanagari.js';

const HONORIFICS = new Set(['ji', 'bhai', 'bhaiya', 'sahab', 'saab', 'sahib', 'shri', 'mr', 'mrs', 'devi', 'didi', 'uncle', 'aunty']);

export function toRomanName(s) {
  const str = String(s ?? '');
  return hasDevanagari(str) ? romanizeDevanagari(str.replace(/[\u0900-\u097F]+/g, (m) => ` ${devToRoman(m)} `)) : str;
}

// Canonical stored form: lowercase roman, honorifics dropped, single spaces.
export function normalizeName(s) {
  const roman = toRomanName(s).toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  return roman.split(/\s+/).filter((w) => w && !HONORIFICS.has(w)).join(' ');
}

// Soften vowel/consonant spelling variation (aa/a, ee/i, w/v, sh/s ...).
export function soften(s) {
  return s
    .replace(/aa+/g, 'a').replace(/ee+|ii+/g, 'i').replace(/oo+|uu+/g, 'u')
    .replace(/w/g, 'v').replace(/z/g, 'j').replace(/ph/g, 'f')
    .replace(/chh/g, 'c').replace(/ch/g, 'c').replace(/sh/g, 's')
    .replace(/(k|g|t|d|b|j)h/g, '$1')
    .replace(/(.)\1+/g, '$1');
}

export function phoneticKey(s) {
  const soft = soften(normalizeName(s)).replace(/\s+/g, '');
  if (!soft) return '';
  const first = soft[0];
  return first + soft.slice(1).replace(/[aeiouy]/g, '');
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

export const ratio = (a, b) => (a || b ? 1 - levenshtein(a, b) / Math.max(a.length, b.length) : 1);

export function nameScore(query, candidate) {
  const q = normalizeName(query);
  const c = normalizeName(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  const qs = soften(q);
  const cs = soften(c);
  if (qs === cs) return 0.97;
  const cTokens = c.split(' ');
  const qTokens = q.split(' ');
  if (cTokens.includes(q) || (qTokens.length > 1 && qTokens.includes(c))) return 0.9;
  const softRatio = ratio(qs, cs);
  let score = softRatio >= 0.72 ? softRatio : 0;
  if (phoneticKey(q) === phoneticKey(c) && softRatio >= 0.6) score = Math.max(score, 0.9);
  // first-token comparison ("ramsh" vs "ramesh kumar")
  const tokenBest = Math.max(...cTokens.map((tk) => ratio(soften(tk), qs)));
  if (tokenBest >= 0.8) score = Math.max(score, 0.85 * tokenBest);
  return score;
}

// items: [{ id, name, aliases?: string[] }]
export function rankMatches(query, items, min = 0.72) {
  const ranked = [];
  for (const it of items) {
    const names = [it.name, ...(it.aliases || [])];
    const score = Math.max(...names.map((n) => nameScore(query, n)));
    if (score >= min) ranked.push({ ...it, score });
  }
  return ranked.sort((a, b) => b.score - a.score);
}

// -> { status: 'EXACT' | 'FUZZY' | 'AMBIGUOUS' | 'NONE', match?, matches }
export function decideMatch(ranked) {
  if (!ranked.length) return { status: 'NONE', matches: [] };
  const top = ranked[0];
  const close = ranked.filter((r) => top.score - r.score <= 0.08);
  if (top.score === 1 && close.length === 1) return { status: 'EXACT', match: top, matches: [top] };
  if (close.length > 1) return { status: 'AMBIGUOUS', matches: close.slice(0, 5) };
  return { status: top.score >= 0.97 ? 'EXACT' : 'FUZZY', match: top, matches: [top] };
}
