import { describe, it, expect } from 'vitest';
import { normalizeText } from '../../src/ai/normalizer.js';

const nums = (s) => normalizeText(s).numberValues;
const NOW = new Date('2026-11-27T06:00:00Z'); // Friday 27 Nov 2026, 11:30 IST

describe('number normalizer (test 18)', () => {
  it.each([
    ['paanch sau', 500], ['dedh sau', 150], ['dhai sau', 250], ['saadhe teen sau', 350], ['ek hazaar', 1000],
    ['pachis sau', 2500], ['five hundred', 500], ['two thousand', 2000], ['५००', 500], ['dedh hazaar', 1500],
    ['savaa sau', 125], ['paune do sau', 175], ['do hazaar paanch sau', 2500], ['ek lakh', 100000], ['2 lac', 200000],
    ['पाँच सौ', 500], ['डेढ़ सौ', 150], ['ढाई सौ', 250], ['साढ़े तीन सौ', 350], ['1,500', 1500], ['₹1,23,456', 123456],
  ])('%s -> %d', (text, expected) => {
    expect(nums(text)).toContain(expected);
  });

  it('handles currency words and attaches', () => {
    expect(nums('500rs')).toEqual([500]);
    expect(nums('Rs. 250 ka samaan')).toEqual([250]);
    expect(nums('300 rupaye ka kharcha')).toEqual([300]);
  });

  it('does not treat the verb "do" in "kar do" as the number 2', () => {
    expect(nums('haan kar do')).toEqual([]);
    expect(nums('Ramesh ko paanch sau rupaye de do')).toEqual([500]);
  });

  it('marks numbers next to rupees and units', () => {
    const n = normalizeText('Cheeni ke 20 packet aaye hain');
    expect(n.numbers[0]).toMatchObject({ value: 20, unit: 'packet', nearRs: false });
    expect(normalizeText('Ramesh ko 500 rupaye').numbers[0].nearRs).toBe(true);
  });
});

describe('dates, units, language', () => {
  it('resolves relative dates in IST', () => {
    expect(normalizeText('aaj ki sale', NOW).dates.date).toBe('2026-11-27');
    expect(normalizeText('kal ki total sale', NOW).dates.date).toBe('2026-11-26');
    expect(normalizeText('parso ka kharcha', NOW).dates.date).toBe('2026-11-25');
  });
  it('resolves ranges', () => {
    expect(normalizeText('is hafte kitni sale hui', NOW).dates.range.key).toBe('this_week');
    expect(normalizeText('pichle hafte ka hisaab', NOW).dates.range.key).toBe('last_week');
    expect(normalizeText('is mahine ka kharcha', NOW).dates.range.key).toBe('this_month');
    expect(normalizeText('pichle mahine ki sale', NOW).dates.range.key).toBe('last_month');
  });
  it('detects units', () => {
    expect(normalizeText('2 darjan, 5 kg, 3 bori').units).toEqual(['dozen', 'kg', 'bori']);
  });
  it('detects language', () => {
    expect(normalizeText('आज पाँच सौ रुपये की सेल हुई').language).toBe('hi');
    expect(normalizeText('aaj ramesh ko udhaar diya').language).toBe('hinglish');
    expect(normalizeText('what is my total sale today').language).toBe('en');
  });
  it('romanizes Devanagari commands', () => {
    expect(normalizeText('रमेश को पाँच सौ रुपये उधार दिया').normalized).toBe('ramesh ko paanch sau rs udhaar diya');
  });
});
