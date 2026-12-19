import { describe, it, expect } from 'vitest';
import { voiceReducer as r, initialVoiceState as init, STATUS_ORDER } from './voiceMachine.js';

const run = (actions, s = init) => actions.reduce(r, s);
const pending = { id: 'p1', summary: 'Ramesh ke naam par ₹500 udhaar add kar doon?', payload: { amount: '500' } };

describe('voice state machine', () => {
  it('starts idle', () => expect(init.status).toBe('idle'));

  it('golden path: idle -> listening -> processing -> awaiting_confirmation -> executing -> completed', () => {
    let s = r(init, { type: 'MIC_START' });
    expect(s.status).toBe('listening');
    s = r(s, { type: 'INTERIM', text: 'Ramesh ko' });
    expect(s.interim).toBe('Ramesh ko');
    s = r(s, { type: 'SUBMIT', text: 'Ramesh ko 500 rupaye udhaar diya' });
    expect(s).toMatchObject({ status: 'processing', transcript: 'Ramesh ko 500 rupaye udhaar diya', interim: '' });
    s = r(s, { type: 'RESULT', data: { state: 'awaiting_confirmation', message: pending.summary, pending } });
    expect(s.status).toBe('awaiting_confirmation');
    expect(s.awaiting).toMatchObject({ kind: 'confirm', pending, needsTap: false });
    s = r(s, { type: 'CONFIRM_START' });
    expect(s.status).toBe('executing');
    s = r(s, { type: 'CONFIRM_DONE', message: 'Ho gaya!' });
    expect(s).toMatchObject({ status: 'completed', awaiting: null, message: 'Ho gaya!' });
  });

  it('interim results are ignored unless listening', () => {
    expect(r(init, { type: 'INTERIM', text: 'x' }).interim).toBe('');
  });

  it('answers and info replies complete immediately (no confirmation needed)', () => {
    for (const st of ['answer', 'info', 'cancelled']) {
      expect(r(run([{ type: 'SUBMIT', text: 'x' }]), { type: 'RESULT', data: { state: st, message: 'm' } }).status).toBe('completed');
    }
  });

  it('slot filling and choices keep the machine waiting for the user', () => {
    const s1 = r(init, { type: 'RESULT', data: { state: 'needs_info', message: 'Kitne rupaye?' } });
    expect(s1).toMatchObject({ status: 'awaiting_confirmation', awaiting: { kind: 'info' } });
    const s2 = r(init, { type: 'RESULT', data: { state: 'needs_choice', message: 'Kaun sa?', choices: [{ id: '1', name: 'Ramesh Kumar' }] } });
    expect(s2.awaiting.kind).toBe('choice');
    expect(s2.awaiting.choices).toHaveLength(1);
  });

  it('high-value actions flag needsTap', () => {
    const s = r(init, { type: 'RESULT', data: { state: 'awaiting_confirmation', needsTap: true, pending, message: 'badi raqam' } });
    expect(s.awaiting.needsTap).toBe(true);
  });

  it('server errors become the error state with the message', () => {
    const s = r(init, { type: 'RESULT', data: { state: 'error', message: 'Samajh nahi aaya', data: { code: 'X' } } });
    expect(s).toMatchObject({ status: 'error', error: { text: 'Samajh nahi aaya' } });
  });

  it('after 2 failed recognitions, text input is offered; success resets the counter', () => {
    let s = r(init, { type: 'RECOGNITION_FAILED', code: 'no-speech', text: 'x' });
    expect(s).toMatchObject({ status: 'error', failures: 1, offerText: false });
    s = r(s, { type: 'RECOGNITION_FAILED', code: 'no-speech', text: 'x' });
    expect(s).toMatchObject({ failures: 2, offerText: true });
    s = r(s, { type: 'RESULT', data: { state: 'answer', message: 'ok' } });
    expect(s).toMatchObject({ failures: 0, offerText: false });
  });

  it('a confirm that fails but is retryable keeps the card (e.g. wrong re-typed amount)', () => {
    const s = run([
      { type: 'RESULT', data: { state: 'awaiting_confirmation', pending, message: 'm' } },
      { type: 'CONFIRM_START' },
      { type: 'CONFIRM_FAILED', keepCard: true, code: 'EXTRA_CONFIRM_REQUIRED', text: 'amount dobara likhein' },
    ]);
    expect(s.status).toBe('awaiting_confirmation');
    expect(s.awaiting.pending.id).toBe('p1');
  });

  it('a confirm that fails permanently (expired / already executed) shows an error and clears the card', () => {
    const s = run([
      { type: 'RESULT', data: { state: 'awaiting_confirmation', pending, message: 'm' } },
      { type: 'CONFIRM_START' },
      { type: 'CONFIRM_FAILED', code: 'ACTION_EXPIRED', text: 'expire' },
    ]);
    expect(s).toMatchObject({ status: 'error', awaiting: null });
  });

  it('expiry timer only affects a visible pending card', () => {
    expect(r(init, { type: 'EXPIRED', text: 'e' }).status).toBe('idle');
    const waiting = r(init, { type: 'RESULT', data: { state: 'awaiting_confirmation', pending, message: 'm' } });
    expect(r(waiting, { type: 'EXPIRED', text: 'e' })).toMatchObject({ status: 'error', awaiting: null });
  });

  it('editing the card updates the summary and keeps waiting', () => {
    const waiting = r(init, { type: 'RESULT', data: { state: 'awaiting_confirmation', pending, message: 'm' } });
    const s = r(waiting, { type: 'PENDING_UPDATED', pending: { ...pending, summary: 'new ₹600' } });
    expect(s.status).toBe('awaiting_confirmation');
    expect(s.message).toBe('new ₹600');
  });

  it('cancel completes; offline draft is an error that never claims success', () => {
    expect(r(init, { type: 'CANCELLED', message: 'cancel' }).status).toBe('completed');
    expect(r(init, { type: 'OFFLINE_DRAFT', text: 'offline' })).toMatchObject({ status: 'error', error: { code: 'OFFLINE' } });
  });

  it('every state is announced', () => {
    expect(STATUS_ORDER).toEqual(['idle', 'listening', 'processing', 'awaiting_confirmation', 'executing', 'completed', 'error']);
  });

  it('RESET returns to idle but remembers failures', () => {
    const s = run([{ type: 'RECOGNITION_FAILED', code: 'a', text: 'a' }, { type: 'RECOGNITION_FAILED', code: 'a', text: 'a' }, { type: 'RESET' }]);
    expect(s).toMatchObject({ status: 'idle', failures: 2, offerText: true });
  });
});
