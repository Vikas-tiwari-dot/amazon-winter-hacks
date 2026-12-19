import { describe, it, expect } from 'vitest';
import { normalizeText } from '../../src/ai/normalizer.js';
import { ruleParse } from '../../src/ai/rules.js';

const customers = ['Ramesh', 'Rakesh', 'Sunita', 'Suresh', 'Meena', 'Imran', 'Gurpreet', 'Lakshmi'];
const products = [
  { name: 'Cheeni', aliases: ['sugar', 'चीनी'] }, { name: 'Chawal', aliases: ['rice'] }, { name: 'Tel', aliases: ['oil'] },
  { name: 'Atta', aliases: ['flour', 'aata'] }, { name: 'Chai Patti', aliases: ['tea'] },
];
const parse = (s) => ruleParse({ norm: normalizeText(s), customers, products });

// Labeled Hinglish / Hindi / English utterances: [text, expected intent, expected fields]
export const LABELED = [
  ['Aaj Ramesh ko 500 rupaye ka samaan udhaar diya', 'ADD_CREDIT', { customer_name: 'ramesh', amount: 500 }],
  ['Ramesh ko paanch sau rupaye udhaar diya', 'ADD_CREDIT', { customer_name: 'ramesh', amount: 500 }],
  ['रमेश को पाँच सौ रुपये उधार दिया', 'ADD_CREDIT', { customer_name: 'ramesh', amount: 500 }],
  ['Suresh ne 200 rupaye wapas kar diye', 'RECORD_REPAYMENT', { customer_name: 'suresh', amount: 200 }],
  ['Sunita ne dedh sau rupaye diye', 'RECORD_REPAYMENT', { customer_name: 'sunita', amount: 150 }],
  ['Aaj 2000 rupaye ki sale hui', 'ADD_SALE', { amount: 2000 }],
  ['Aaj do hazaar rupaye ki sale hui', 'ADD_SALE', { amount: 2000 }],
  ['Aaj 300 rupaye ka kharcha hua', 'ADD_EXPENSE', { amount: 300 }],
  ['Bijli ka bill 1500 rupaye pay kiya', 'ADD_EXPENSE', { amount: 1500, category: 'Electricity' }],
  ['Kiraya dedh hazaar rupaye diya kharcha', 'ADD_EXPENSE', { amount: 1500, category: 'Rent' }],
  ['Cheeni ke 20 packet aaye hain', 'ADD_STOCK', { product_name: 'cheeni', quantity: 20, unit: 'packet' }],
  ['Chawal ke 2 packet bik gaye', 'REMOVE_STOCK', { product_name: 'chawal', quantity: 2 }],
  ['Tel ka stock 10 litre kar do', 'UPDATE_STOCK', { product_name: 'tel', quantity: 10, unit: 'l' }],
  ['Cheeni kitni bachi hai', 'GET_INVENTORY', { product_name: 'cheeni' }],
  ['Cheeni ka bhaav kitna hai', 'GET_INVENTORY', { product_name: 'cheeni' }],
  ['Kaun se products ka stock kam hai', 'GET_LOW_STOCK', {}],
  ['Ramesh ka total udhaar kitna hai', 'GET_CUSTOMER_BALANCE', { customer_name: 'ramesh' }],
  ['Ramesh ka account batao', 'GET_CUSTOMER_BALANCE', { customer_name: 'ramesh' }],
  ['Sabse zyada udhaar kis customer ka hai', 'GET_ALL_DUES', {}],
  ['Kitne customers ka payment pending hai', 'GET_ALL_DUES', {}],
  ['Aaj ki sale kitni hui', 'GET_SALES', { date: 'today' }],
  ['Kal ki total sale batao', 'GET_SALES', {}],
  ['Is hafte kitni sale hui', 'GET_SALES', { date_range: 'this_week' }],
  ['Is mahine ka total kharcha batao', 'GET_EXPENSES', { date_range: 'this_month' }],
  ['Aaj ka estimated profit kitna hai', 'GET_PROFIT', {}],
  ['Aaj ka hisaab batao', 'GET_BUSINESS_SUMMARY', {}],
  ['Mujhe aaj ka business summary batao', 'GET_BUSINESS_SUMMARY', {}],
  ['Ramesh ka reminder bhejo', 'SEND_REMINDER', { customer_name: 'ramesh' }],
  ['Aaj kaun kaun se customers ne paise diye', 'GET_REPAYMENTS', {}],
  ['What is my total sale today', 'GET_SALES', {}],
  ['blah blah kuch bhi', 'UNKNOWN', {}],
];

describe('rule-based fallback parser: labeled utterances', () => {
  it('reports accuracy', () => {
    let ok = 0;
    const failures = [];
    for (const [text, intent, fields] of LABELED) {
      const r = parse(text);
      let pass = r.intent === intent;
      for (const [k, v] of Object.entries(fields)) {
        if (k === 'date') continue; // relative-date value depends on "today"
        if (String(r[k]).toLowerCase() !== String(v).toLowerCase()) pass = false;
      }
      if (pass) ok++; else failures.push(`${text} -> ${r.intent} ${JSON.stringify(r)}`);
    }
    const acc = ok / LABELED.length;
    console.log(`Rule-parser accuracy: ${ok}/${LABELED.length} = ${(acc * 100).toFixed(1)}%`);
    if (failures.length) console.log(failures.join('\n'));
    expect(acc).toBeGreaterThanOrEqual(0.9);
  });

  it('never invents an amount', () => {
    expect(parse('Ramesh ko udhaar diya').amount).toBeNull();
    expect(parse('Ramesh ko udhaar diya').missing_fields).toContain('amount');
  });
});
