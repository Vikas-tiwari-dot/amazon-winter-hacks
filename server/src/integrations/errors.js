// Errors for external (AWS) integrations. `kind` drives retry and the message shown to users; nothing here ever
// contains credentials or user transcripts.
export class IntegrationError extends Error {
  constructor(service, kind, message, { retryable = false, cause } = {}) {
    super(message);
    this.name = 'IntegrationError';
    this.service = service; // 'stt' | 'llm' | 'tts' | 'queue'
    this.kind = kind; // unconfigured | sdk_missing | auth | throttled | timeout | network | bad_request | service | empty
    this.retryable = retryable;
    if (cause) this.cause = cause;
  }
}

const THROTTLE = /^(ThrottlingException|TooManyRequestsException|LimitExceededException|ProvisionedThroughputExceededException|RequestLimitExceeded|ServiceQuotaExceededException)$/;
const AUTH = /^(AccessDenied|AccessDeniedException|UnrecognizedClientException|ExpiredToken|ExpiredTokenException|InvalidSignatureException|InvalidClientTokenId|CredentialsProviderError|UnauthorizedException|SignatureDoesNotMatch)$/;
const SERVICE = /^(ServiceUnavailableException|InternalServerException|InternalFailure|ModelTimeoutException|ModelNotReadyException|ServiceFailureException|InternalFailureException|ModelErrorException)$/;
const BAD = /^(ValidationException|BadRequestException|InvalidParameterValueException|InvalidParameterCombinationException|TextLengthExceededException|LanguageNotSupportedException|InvalidSsmlException|EngineNotSupportedException|ResourceNotFoundException|ModelStreamErrorException)$/;
const NET = /(ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|socket hang up|network)/i;

// Maps an AWS SDK v3 error to an IntegrationError with the right retry semantics.
export function classifyAwsError(service, err) {
  if (err instanceof IntegrationError) return err;
  const name = err?.name || err?.Code || '';
  const status = err?.$metadata?.httpStatusCode;
  const msg = String(err?.message || name || 'unknown error').slice(0, 300);
  if (name === 'AbortError' || /aborted|timed? ?out/i.test(msg) && !AUTH.test(name)) return new IntegrationError(service, 'timeout', 'The AWS call timed out.', { retryable: true, cause: err });
  if (THROTTLE.test(name) || status === 429) return new IntegrationError(service, 'throttled', 'AWS is throttling requests.', { retryable: true, cause: err });
  if (AUTH.test(name) || status === 401 || status === 403) return new IntegrationError(service, 'auth', 'AWS rejected the credentials or permissions for this call.', { cause: err });
  if (SERVICE.test(name) || (status && status >= 500)) return new IntegrationError(service, 'service', 'The AWS service had a temporary problem.', { retryable: true, cause: err });
  if (BAD.test(name) || status === 400 || status === 404) return new IntegrationError(service, 'bad_request', `AWS rejected the request (${name || status}).`, { cause: err });
  if (NET.test(msg) || NET.test(err?.code || '')) return new IntegrationError(service, 'network', 'Could not reach AWS.', { retryable: true, cause: err });
  return new IntegrationError(service, 'service', msg, { cause: err });
}
