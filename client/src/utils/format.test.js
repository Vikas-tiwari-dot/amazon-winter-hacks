import { describe, it, expect } from 'vitest';
import { inr, fmtDate, qty, istYmd } from './format.js';

describe('formatters', () => {
  it('uses Indian digit grouping', () => {
    expect(inr(123456)).toBe('₹1,23,456');
    expect(inr('1500')).toBe('₹1,500');
    expect(inr(5200.5)).toBe('₹5,200.5');
    expect(inr(null)).toBe('₹0');
    expect(inr(1234567, { symbol: false })).toBe('12,34,567');
  });
  it('formats dates in IST as DD MMM YYYY', () => {
    expect(fmtDate('2026-11-27T20:00:00Z')).toBe('28 Nov 2026'); // 01:30 IST next day
    expect(fmtDate('2026-11-27T06:00:00Z')).toBe('27 Nov 2026');
  });
  it('istYmd follows the IST calendar day', () => {
    expect(istYmd('2026-11-27T20:00:00Z')).toBe('2026-11-28');
  });
  it('quantities', () => expect(qty(8)).toBe('8'));
});
