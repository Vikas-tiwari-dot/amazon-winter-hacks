// Pure state machine for the voice assistant UI. No browser APIs here, so it is unit-testable.
// States: idle | listening | processing | awaiting_confirmation | executing | completed | error
export const initialVoiceState = {
  status: 'idle',
  interim: '',
  transcript: '',
  message: '',          // text shown + spoken for the latest assistant reply
  awaiting: null,       // { kind: 'confirm' | 'info' | 'choice', pending?, choices?, needsTap? }
  extracted: null,
  data: null,
  error: null,          // { code, text }
  failures: 0,          // consecutive recognition failures; >= 2 offers text input
  offerText: false,
};

export function voiceReducer(state, action) {
  switch (action.type) {
    case 'MIC_START':
      return { ...state, status: 'listening', interim: '', error: null };
    case 'INTERIM':
      return state.status === 'listening' ? { ...state, interim: action.text } : state;
    case 'SUBMIT': // final transcript (spoken or typed) sent to the server
      return { ...state, status: 'processing', transcript: action.text, interim: '', error: null, offerText: state.offerText && state.failures >= 2 };
    case 'RECOGNITION_FAILED': {
      const failures = state.failures + 1;
      return { ...state, status: 'error', interim: '', failures, offerText: failures >= 2, error: { code: action.code, text: action.text } };
    }
    case 'MIC_STOP':
      return state.status === 'listening' ? { ...state, status: 'idle', interim: '' } : state;
    case 'RESULT': {
      const d = action.data;
      const base = { ...state, failures: 0, offerText: false, message: d.message, extracted: d.extracted ?? null, data: d.data ?? null, error: null, interim: '' };
      switch (d.state) {
        case 'awaiting_confirmation':
          return { ...base, status: 'awaiting_confirmation', awaiting: { kind: 'confirm', pending: d.pending, needsTap: Boolean(d.needsTap) } };
        case 'needs_info':
          return { ...base, status: 'awaiting_confirmation', awaiting: { kind: 'info' } };
        case 'needs_choice':
          return { ...base, status: 'awaiting_confirmation', awaiting: { kind: 'choice', choices: d.choices || null, allowNew: !d.choices } };
        case 'completed':
        case 'answer':
        case 'info':
        case 'cancelled':
          return { ...base, status: 'completed', awaiting: null };
        case 'error':
        default:
          return { ...base, status: 'error', awaiting: null, error: { code: d.data?.code || 'SERVER', text: d.message } };
      }
    }
    case 'PENDING_UPDATED': // card edited
      return state.awaiting?.pending ? { ...state, message: action.pending.summary, awaiting: { ...state.awaiting, pending: action.pending } } : state;
    case 'CONFIRM_START':
      return { ...state, status: 'executing', error: null };
    case 'CONFIRM_DONE':
      return { ...state, status: 'completed', awaiting: null, message: action.message, data: action.data ?? null };
    case 'CONFIRM_FAILED': // keep the card when it can be retried (e.g. typed amount mismatch)
      return { ...state, status: action.keepCard ? 'awaiting_confirmation' : 'error', awaiting: action.keepCard ? state.awaiting : null, error: { code: action.code, text: action.text }, message: action.text };
    case 'CANCELLED':
      return { ...state, status: 'completed', awaiting: null, message: action.message };
    case 'EXPIRED':
      return state.status === 'awaiting_confirmation' && state.awaiting?.pending ? { ...state, status: 'error', awaiting: null, error: { code: 'ACTION_EXPIRED', text: action.text } } : state;
    case 'OFFLINE_DRAFT':
      return { ...state, status: 'error', error: { code: 'OFFLINE', text: action.text } };
    case 'RESET':
      return { ...initialVoiceState, failures: state.failures, offerText: state.offerText };
    default:
      return state;
  }
}

// Each state is also announced as text for screen readers (aria-live) and shown visually.
export const STATUS_ORDER = ['idle', 'listening', 'processing', 'awaiting_confirmation', 'executing', 'completed', 'error'];
