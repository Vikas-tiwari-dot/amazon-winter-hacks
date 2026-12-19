import test from 'node:test';
import assert from 'node:assert/strict';
import { rms, concatFloat32, downsample, floatTo16BitPCM, toTranscribePcm, seconds, TARGET_RATE } from './pcm.js';
import { createSseParser } from './sse.js';

test('pcm: rms, concat and clipping-safe 16-bit conversion', () => {
  assert.equal(rms(new Float32Array(0)), 0); assert.equal(rms(new Float32Array([1, -1, 1, -1])), 1);
  assert.deepEqual([...concatFloat32([new Float32Array([1, 2]), new Float32Array([3])])], [1, 2, 3]);
  assert.deepEqual([...floatTo16BitPCM(new Float32Array([0, 1, -1, 2, -2, 0.5]))], [0, 32767, -32768, 32767, -32768, 16384]);
});
test('pcm: 48 kHz -> 16 kHz keeps duration and the tone (box filter averages windows)', () => {
  const inRate = 48000; const n = inRate; // 1 second of 440 Hz
  const sine = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / inRate) * 0.5);
  const out = downsample(sine, inRate, 16000);
  assert.equal(out.length, 16000);
  assert.ok(Math.abs(rms(out) - rms(sine)) < 0.03, `rms ${rms(out)} vs ${rms(sine)}`);
  assert.equal(downsample(sine, 16000, 16000), sine);
  assert.throws(() => downsample(sine, 8000, 16000), RangeError);
  const pcm = toTranscribePcm([sine.subarray(0, 24000), sine.subarray(24000)], inRate);
  assert.equal(pcm.length, 16000); assert.equal(seconds(pcm), 1); assert.equal(TARGET_RATE, 16000);
});
test('pcm: 44.1 kHz input (non-integer ratio) still yields the right length', () => {
  assert.equal(downsample(new Float32Array(44100), 44100, 16000).length, 16000);
});

test('sse: events split across arbitrary chunk boundaries, CRLF, comments, multi-line data', () => {
  const stream = 'event: partial\ndata: {"text":"ramesh"}\n\n: keep-alive\nevent: final\r\ndata: {"text":"ramesh ko 500",\r\ndata: "confidence":0.9}\r\n\r\nevent: error\ndata: plain text\n\n';
  for (const size of [1, 2, 3, 7, 1000]) {
    const got = []; const p = createSseParser((e, d) => got.push([e, d]));
    for (let i = 0; i < stream.length; i += size) p.push(stream.slice(i, i + size));
    p.end();
    assert.deepEqual(got, [['partial', { text: 'ramesh' }], ['final', { text: 'ramesh ko 500', confidence: 0.9 }], ['error', 'plain text']], `chunk size ${size}`);
  }
});
test('sse: a stream that ends without a blank line still delivers the last event; empty events are ignored', () => {
  const got = []; const p = createSseParser((e, d) => got.push([e, d]));
  p.push('event: final\ndata: {"a":1}'); p.end();
  assert.deepEqual(got, [['final', { a: 1 }]]);
  const none = []; const q = createSseParser((e, d) => none.push(d)); q.push('\n\n: comment\n\n'); q.end(); assert.deepEqual(none, []);
});
