// Rule-based fallback parser: used when Groq is unavailable / times out / returns invalid output,
// so simple commands still work. Output has the same shape as the LLM schema.
import { nameScore } from './matching.js';
import { canonicalUnit } from './normalizer.js';

const STOP = new Set((
  'aaj kal parso rs ko ne ka ki ke se mein me hai hain hua hui hue diya diye dia kiya kiye kar karo do de le lo ' +
  'samaan saman maal total sabse sab sabka saare sare customer customers kis kisko kitne kitna kitni kaun kaunsa ' +
  'is us ye wo woh yeh aur bhi wahi amount naya nayi pichle pichla iss ek stock bhaav rate price udhaar udhar ' +
  'sale bechi becha bik gaye gaya aaye aaya wapas paise paisa payment batao bata dikhao sunao hisaab account ' +
  'balance reminder bhejo bhej baaki baki pending quantity qty packet kg litre piece gram dozen bori peti bottle ' +
  'product kharcha kharch bill bijli kiraya salary the a an of to for and'
).split(' '));

const REQUIRED = {
  ADD_SALE: [], ADD_EXPENSE: ['amount'], ADD_CREDIT: ['customer_name', 'amount'],
  RECORD_REPAYMENT: ['customer_name', 'amount'], ADD_STOCK: ['product_name', 'quantity'],
  REMOVE_STOCK: ['product_name', 'quantity'], UPDATE_STOCK: ['product_name', 'quantity'],
  GET_CUSTOMER_BALANCE: ['customer_name'], SEND_REMINDER: ['customer_name'],
};
export const requiredFields = (intent) => REQUIRED[intent] || [];

function findCustomer(tokens, customers) {
  let best = null;
  tokens.forEach((t, i) => {
    if (t.length < 3 || STOP.has(t) || /^\d/.test(t)) return;
    for (const name of customers) {
      const s = Math.max(nameScore(t, name), i + 1 < tokens.length ? nameScore(`${t} ${tokens[i + 1]}`, name) : 0);
      if (s >= 0.85 && (!best || s > best.score)) best = { text: t, score: s, index: i };
    }
  });
  return best;
}

function findProduct(tokens, products) {
  let best = null;
  for (const p of products) {
    for (const alias of [p.name, ...(p.aliases || [])]) {
      const len = alias.trim().split(/\s+/).length;
      for (let i = 0; i + len <= tokens.length; i++) {
        const win = tokens.slice(i, i + len);
        if (win.some((w) => /^\d/.test(w) || (len === 1 && STOP.has(w)))) continue;
        const s = nameScore(win.join(' '), alias);
        if (s >= 0.85 && (!best || s > best.score)) best = { text: win.join(' '), score: s, index: i, len };
      }
    }
  }
  return best;
}

function inferCategory(N) {
  if (/\b(bijli|electricity|light bill|current bill)\b/.test(N)) return 'Electricity';
  if (/\b(kiraya|rent)\b/.test(N)) return 'Rent';
  if (/\b(transport|petrol|diesel|gaadi|gadi|bhada|bhaada)\b/.test(N)) return 'Transport';
  if (/\b(salary|tankhwah|pagar|pagaar|majdoori|mazdoori)\b/.test(N)) return 'Salary';
  if (/\b(repair|maintenance|marammat)\b/.test(N)) return 'Maintenance';
  if (/\b(maal|samaan|purchase|kharid|kharida)\b/.test(N)) return 'Purchase of goods';
  return 'Other';
}

export function ruleParse({ norm, customers = [], products = [] }) {
  const N = norm.normalized;
  const T = norm.tokens;
  const has = (re) => re.test(N);
  const isQ = has(/\b(kitna|kitni|kitne|batao|bata|btao|dikhao|sunao|total|show|tell)\b/);

  const prod = findProduct(T, products);
  const prodTokens = new Set();
  if (prod) for (let k = 0; k < prod.len; k++) prodTokens.add(prod.index + k);

  const qtyNum = norm.numbers.find((n) => n.unit && !n.nearRs) || null;
  const otherNums = norm.numbers.filter((n) => n !== qtyNum);
  const rsNum = otherNums.find((n) => n.nearRs) || null;
  const amountNum = rsNum || (otherNums.length === 1 && !prod ? otherNums[0] : null);

  // customer: known names first, then "<name> ko/ne/ka"
  const known = findCustomer(T.filter((_, i) => !prodTokens.has(i)), customers);
  let custName = known?.text || null;
  if (!custName) {
    for (let i = 1; i < T.length; i++) {
      if (['ko', 'ne', 'ka', 'ki', 'ke'].includes(T[i])) {
        const c = T[i - 1];
        if (c && !STOP.has(c) && !/^\d/.test(c) && c.length >= 2 && !prodTokens.has(i - 1) && !canonicalUnit(c)) { custName = c; break; }
      }
    }
  }

  let intent = 'UNKNOWN';
  if (has(/\b(reminder|yaad dila|remind)\b/)) intent = 'SEND_REMINDER';
  else if (has(/\b(kaun kaun|kaun se|kitne)\b/) && has(/\b(paise|payment|wapas|paid)\b/) && has(/\b(diye|diya|kiye|kiya|dia|hue|hua)\b/) && !has(/\b(pending|baaki|baki)\b/)) intent = 'GET_REPAYMENTS';
  else if (has(/\bsabse zyada\b/) && has(/\b(udhaar|udhar|baaki)\b/) || has(/\bkitne customers?\b/) || (has(/\b(pending|baaki|baki|dues)\b/) && !custName) || (has(/\b(sab|sabka|saare|sare)\b/) && has(/\b(udhaar|udhar)\b/) && isQ)) intent = 'GET_ALL_DUES';
  else if (custName && has(/\b(udhaar|udhar|account|balance|baaki|baki|hisaab|pending)\b/) && (isQ || has(/\b(account|balance)\b/)) && !has(/\b(diya|diye|dia|wapas)\b/)) intent = 'GET_CUSTOMER_BALANCE';
  else if (!qtyNum && (has(/\b(low stock|kam stock|khatam)\b/) || (has(/\bstock\b/) && has(/\bkam\b/)))) intent = 'GET_LOW_STOCK';
  else if (prod && has(/\b(kitni|kitna|kitne)\b/) && has(/\b(bachi|bacha|bache|stock|hai)\b/)) intent = 'GET_INVENTORY';
  else if (prod && has(/\b(bhaav|bhav|rate|price|kimat|daam)\b/)) intent = 'GET_INVENTORY';
  else if (has(/\binventory\b/) || (has(/\bstock\b/) && isQ && !qtyNum && !prod)) intent = 'GET_INVENTORY';
  else if (has(/\b(profit|munafa|nafa)\b/)) intent = 'GET_PROFIT';
  else if (has(/\b(hisaab|summary)\b/) && !has(/\b(diya|diye)\b/)) intent = 'GET_BUSINESS_SUMMARY';
  else if (has(/\b(sale|bikri|bikree)\b/) && isQ && !amountNum) intent = 'GET_SALES';
  else if (has(/\b(kharcha|kharch|expense|expenses)\b/) && isQ && !amountNum) intent = 'GET_EXPENSES';
  else if (prod && qtyNum && has(/\bstock\b/) && has(/\b(kar|set|banao|rakh)\b/)) intent = 'UPDATE_STOCK';
  else if (prod && qtyNum && has(/\b(bik|bika|bikey|nikale|nikal|kharab|damage|expire)\b/)) intent = 'REMOVE_STOCK';
  else if (prod && qtyNum && has(/\b(aaye|aaya|aayi|add|jode|jodo|mange|mangaye|kharide|kharida|purchase|mila|mile|stock mein)\b|\baa gaye\b|\baa gaya\b/)) intent = 'ADD_STOCK';
  else if (custName && amountNum && (has(/\b(wapas|lauta|return|paid|jama|chuka)\b/) || (has(/\bne\b/) && has(/\b(diye|diya|dia)\b/)))) intent = 'RECORD_REPAYMENT';
  else if (amountNum && has(/\b(kharcha|kharch|expense|bill|kiraya|rent|salary|tankhwah|pagar|pagaar|bhada|petrol|diesel|maintenance|repair|bijli|transport)\b/)) intent = 'ADD_EXPENSE';
  else if (custName && has(/\b(udhaar|udhar|credit|baaki|baki)\b/) && !isQ) intent = 'ADD_CREDIT';
  else if (has(/\b(sale|bikri|bechi|becha|bech|sold)\b/) && (amountNum || (prod && qtyNum) || qtyNum)) intent = 'ADD_SALE';

  const out = {
    intent,
    customer_name: ['ADD_CREDIT', 'RECORD_REPAYMENT', 'GET_CUSTOMER_BALANCE', 'SEND_REMINDER'].includes(intent) ? custName : null,
    amount: ['ADD_SALE', 'ADD_EXPENSE', 'ADD_CREDIT', 'RECORD_REPAYMENT'].includes(intent) && amountNum ? amountNum.value : null,
    product_name: prod?.text ?? null,
    quantity: qtyNum ? qtyNum.value : (prod && otherNums.length === 1 && !rsNum && /STOCK/.test(intent) ? otherNums[0].value : null),
    unit: qtyNum && qtyNum.unit !== 'qty' ? qtyNum.unit : (norm.units[0] ?? null),
    category: intent === 'ADD_EXPENSE' ? inferCategory(N) : null,
    date: norm.dates.date,
    date_range: norm.dates.range?.key ?? null,
    description: null,
    confidence: 0.2,
    missing_fields: [],
    clarification_question: null,
    language: norm.language,
  };
  if (intent === 'GET_INVENTORY' && has(/\b(bhaav|bhav|rate|price|kimat|daam)\b/)) out.description = 'price';
  if (intent === 'UPDATE_STOCK' && !out.quantity && otherNums.length) out.quantity = otherNums[0].value;
  if (intent === 'REMOVE_STOCK') out.description = has(/\b(kharab|damage|expire)\b/) ? 'damage' : 'sale';

  if (intent !== 'UNKNOWN') {
    out.missing_fields = requiredFields(intent).filter((f) => out[f] === null || out[f] === undefined);
    out.confidence = out.missing_fields.length ? 0.55 : 0.78;
  }
  return out;
}

// Name extraction for follow-ups like "Aur Suresh ka?" / "Wahi amount Sunita ko bhi".
export function guessName(norm, customers = []) {
  const known = findCustomer(norm.tokens, customers);
  if (known) return known.text;
  const T = norm.tokens;
  for (let i = 0; i < T.length; i++) {
    const nextIsMarker = ['ko', 'ne', 'ka', 'ki', 'ke', 'bhi'].includes(T[i + 1]);
    const c = T[i];
    if (nextIsMarker && !STOP.has(c) && !/^\d/.test(c) && c.length >= 2 && !canonicalUnit(c)) return c;
  }
  return null;
}
