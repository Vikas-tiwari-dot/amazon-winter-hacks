// Pure audio helpers for server-side speech recognition (Amazon Transcribe wants 16 kHz, 16-bit, mono PCM).
export const TARGET_RATE = 16000;

export const rms = (samples) => { let s = 0; for (let i = 0; i < samples.length; i++) s += samples[i] * samples[i]; return samples.length ? Math.sqrt(s / samples.length) : 0; };

export function concatFloat32(chunks) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// Box-filter decimation (averages each input window), which is enough for speech and avoids aliasing from naive skipping.
export function downsample(input, inRate, outRate = TARGET_RATE) {
  if (outRate > inRate) throw new RangeError('cannot upsample');
  if (outRate === inRate) return input;
  const ratio = inRate / outRate;
  const n = Math.floor(input.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.floor(i * ratio); const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0; for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

export function floatTo16BitPCM(input) {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) { const s = Math.max(-1, Math.min(1, input[i])); out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff); }
  return out;
}

// Float32 chunks captured at `inRate` -> Int16 PCM at 16 kHz ready to upload. Returns an ArrayBuffer-backed Int16Array.
export const toTranscribePcm = (chunks, inRate) => floatTo16BitPCM(downsample(concatFloat32(chunks), inRate, TARGET_RATE));
export const seconds = (pcm16) => pcm16.length / TARGET_RATE;
