// MOCK text-to-speech: a short SILENT wav, flagged as a mock. The browser keeps using its own speechSynthesis voice.
export function createMockTts() {
  const rate = 8000; const samples = 1600; // 0.2 s
  const data = Buffer.alloc(samples * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  const wav = Buffer.concat([h, data]);
  return { provider: 'mock', isMock: true, async synthesize() { return { audio: wav, contentType: 'audio/wav', voice: 'mock-silent', engine: 'mock', provider: 'mock', isMock: true }; } };
}
