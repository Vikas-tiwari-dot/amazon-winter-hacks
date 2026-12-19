// Integration configuration. PURE (no imports): resolves which provider serves each capability and validates it.
//   INTEGRATION_MODE=LOCAL_MOCK (default): no AWS credentials needed. Servers use mocks/rules; browser handles speech.
//   INTEGRATION_MODE=AWS                 : defaults switch to real AWS services.
// Per-service overrides (STT_PROVIDER, LLM_PROVIDER, TTS_PROVIDER, QUEUE_PROVIDER) always win, so you can enable AWS one
// service at a time. A provider is only ever reported "verified" after a real call succeeded (see integrations/health.js).
export const MODES = ['LOCAL_MOCK', 'AWS'];
const STT = ['mock', 'transcribe'];
const LLM = ['rules', 'groq', 'bedrock'];
const TTS = ['mock', 'polly'];
const QUEUE = ['local', 'sqs'];

export function resolveIntegrationConfig(e = process.env) {
  const issues = [];
  const mode = (e.INTEGRATION_MODE || 'LOCAL_MOCK').toUpperCase();
  if (!MODES.includes(mode)) issues.push({ level: 'error', code: 'BAD_MODE', message: `INTEGRATION_MODE must be one of ${MODES.join(', ')}` });
  const aws = mode === 'AWS';
  const pick = (name, allowed, dflt) => {
    const v = (e[name] || dflt).toLowerCase();
    if (!allowed.includes(v)) { issues.push({ level: 'error', code: `BAD_${name}`, message: `${name} must be one of ${allowed.join(', ')}` }); return dflt; }
    return v;
  };
  const groqSet = Boolean(e.GROQ_API_KEY && e.GROQ_MODEL);
  const cfg = {
    mode,
    region: e.AWS_REGION || e.AWS_DEFAULT_REGION || '',
    stt: { provider: pick('STT_PROVIDER', STT, aws ? 'transcribe' : 'mock'), defaultLanguage: e.TRANSCRIBE_LANGUAGE || 'hi-IN', minConfidence: Number(e.ASR_MIN_CONFIDENCE ?? 0.7) },
    llm: { provider: pick('LLM_PROVIDER', LLM, aws ? 'bedrock' : groqSet ? 'groq' : 'rules'), modelId: e.BEDROCK_MODEL_ID || '', advisorNarration: e.ADVISOR_LLM_NARRATION === 'true' },
    tts: { provider: pick('TTS_PROVIDER', TTS, aws ? 'polly' : 'mock'), voiceId: e.POLLY_VOICE_ID || 'Kajal', engine: (e.POLLY_ENGINE || 'neural').toLowerCase(), fallbackVoiceId: e.POLLY_FALLBACK_VOICE_ID || 'Aditi' },
    queue: { provider: pick('QUEUE_PROVIDER', QUEUE, aws && e.SQS_QUEUE_URL ? 'sqs' : 'local'), queueUrl: e.SQS_QUEUE_URL || '' },
    aiDailyCallLimit: Number(e.AI_DAILY_CALL_LIMIT ?? 400),
  };
  const needRegion = [cfg.stt.provider === 'transcribe', cfg.llm.provider === 'bedrock', cfg.tts.provider === 'polly', cfg.queue.provider === 'sqs'].some(Boolean);
  if (needRegion && !cfg.region) issues.push({ level: 'error', code: 'AWS_REGION_MISSING', message: 'AWS_REGION is required when any AWS provider is enabled' });
  if (cfg.llm.provider === 'bedrock' && !cfg.llm.modelId) issues.push({ level: 'error', code: 'BEDROCK_MODEL_ID_MISSING', message: 'BEDROCK_MODEL_ID (model id or inference-profile id) is required for LLM_PROVIDER=bedrock' });
  if (cfg.llm.provider === 'groq' && !groqSet) issues.push({ level: 'error', code: 'GROQ_MISSING', message: 'LLM_PROVIDER=groq needs GROQ_API_KEY and GROQ_MODEL' });
  if (cfg.queue.provider === 'sqs' && !cfg.queue.queueUrl) issues.push({ level: 'error', code: 'SQS_QUEUE_URL_MISSING', message: 'SQS_QUEUE_URL is required for QUEUE_PROVIDER=sqs' });
  if (!['neural', 'standard'].includes(cfg.tts.engine)) issues.push({ level: 'error', code: 'BAD_POLLY_ENGINE', message: 'POLLY_ENGINE must be neural or standard' });
  if (!['hi-IN', 'en-IN'].includes(cfg.stt.defaultLanguage)) issues.push({ level: 'error', code: 'BAD_TRANSCRIBE_LANGUAGE', message: 'TRANSCRIBE_LANGUAGE must be hi-IN or en-IN' });
  if (!(cfg.stt.minConfidence >= 0 && cfg.stt.minConfidence <= 1)) issues.push({ level: 'error', code: 'BAD_ASR_MIN_CONFIDENCE', message: 'ASR_MIN_CONFIDENCE must be between 0 and 1' });
  if (/^(AKIA|ASIA)[A-Z0-9]{12,}$/.test(String(e.AWS_ACCESS_KEY_ID || ''))) issues.push({ level: 'warn', code: 'STATIC_KEYS', message: 'Static AWS access keys detected. Prefer an IAM role or SSO profile; never commit keys.' });
  if (aws && !e.INTERNAL_JOB_SECRET) issues.push({ level: 'warn', code: 'JOB_SECRET_MISSING', message: 'INTERNAL_JOB_SECRET is not set: scheduled jobs from AWS cannot authenticate to /internal/jobs/run' });
  return { ...cfg, issues, ok: !issues.some((i) => i.level === 'error') };
}

// The browser decides how to capture/play speech from this. Mocks never replace the browser's real recogniser/voice.
export const capabilitiesOf = (cfg) => ({ stt: cfg.stt.provider === 'transcribe' ? 'server' : 'browser', tts: cfg.tts.provider === 'polly' ? 'server' : 'browser', minConfidence: cfg.stt.minConfidence, languages: ['hi-IN', 'en-IN'] });
