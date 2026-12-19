import { describe, it, expect } from 'vitest';
import { normalizeText } from '../../src/ai/normalizer.js';
import { detectControl } from '../../src/ai/control.js';

const c = (s, pending = true) => detectControl(normalizeText(s), { hasPending: pending });

describe('control words', () => {
  it.each(['haan', 'ha', 'ji', 'theek hai', 'kar do', 'yes', 'confirm', 'sahi hai', 'haan ji', 'हाँ', 'जी', 'ठीक है'])(
    'confirms: %s', (s) => expect(c(s).type).toBe('CONFIRM'));
  it.each(['nahi', 'mat karo', 'cancel', 'ruko', 'galat hai', 'नहीं', 'cancel kar do'])(
    'rejects: %s', (s) => expect(c(s).type).toBe('REJECT'));
  it('confirm words inside a longer command are NOT a confirmation', () => {
    expect(c('Ramesh ko 500 rupaye udhaar de do').type).toBe(null);
    expect(c('haan Ramesh ko 500 udhaar').type).toBe(null);
  });
  it('detects an amount edit', () => {
    expect(c('nahi 600 rupaye')).toEqual({ type: 'EDIT_AMOUNT', amount: 600 });
    expect(c('nahi 600', false).type).not.toBe('EDIT_AMOUNT'); // nothing pending to edit
  });
  it('ambiguous replies are not confirmations', () => {
    expect(c('shayad').type).toBe(null);
    expect(c('hmm').type).toBe(null);
  });
  it('undo / repeat / help', () => {
    expect(c('undo').type).toBe('UNDO');
    expect(c('pichla wala hatao').type).toBe('UNDO');
    expect(c('dobara bolo').type).toBe('REPEAT');
    expect(c('madad').type).toBe('HELP');
  });
});
