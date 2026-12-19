// MOCK speech-to-text. It cannot hear audio. It only returns a transcript the caller supplied (tests/dev), clearly flagged.
import { IntegrationError } from '../errors.js';

export function createMockStt() {
  return {
    provider: 'mock', isMock: true,
    async transcribe({ mockTranscript, onPartial } = {}) {
      if (!mockTranscript) throw new IntegrationError('stt', 'unconfigured', 'MOCK speech-to-text cannot transcribe audio. Use the browser recogniser, send an x-mock-transcript header, or set STT_PROVIDER=transcribe.');
      onPartial?.(String(mockTranscript));
      return { text: String(mockTranscript), confidence: 0.95, items: [], language: 'mock', provider: 'mock', isMock: true };
    },
  };
}
