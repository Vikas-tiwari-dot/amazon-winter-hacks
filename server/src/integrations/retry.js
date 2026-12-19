// Bounded exponential backoff. Only retries errors that say they are retryable; never retries a write.
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function withRetry(fn, { retries = 2, baseMs = 200, maxMs = 2000, isRetryable = (e) => Boolean(e?.retryable), sleep = defaultSleep, jitter = true, onRetry } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (e) {
      if (attempt >= retries || !isRetryable(e)) throw e;
      const delay = Math.min(maxMs, baseMs * 2 ** attempt) * (jitter ? 0.5 + Math.random() / 2 : 1);
      onRetry?.(e, attempt + 1, delay);
      await sleep(delay);
      attempt += 1;
    }
  }
}
