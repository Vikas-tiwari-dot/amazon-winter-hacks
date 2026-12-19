// SARATHI job worker (AWS Lambda, SQS event source). EventBridge Scheduler puts {"type":"tick","scheduledFor":...} on the queue;
// this function signs the exact message body (HMAC-SHA256 over `${timestamp}.${body}`) and POSTs it to the API's
// /internal/jobs/run. It never touches the database and never performs financial writes: the API (Express) does the work.
// Partial batch failures are reported so only the failed messages are retried (and eventually land in the DLQ).
import crypto from 'node:crypto';

const sign = (secret, ts, body) => crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');

export function makeHandler({ fetchFn = fetch, getSecret, apiBase, now = Date.now, timeoutMs = 25_000, log = (o) => console.log(JSON.stringify(o)) }) {
  if (!apiBase || !/^https?:\/\//.test(apiBase)) throw new Error('API_BASE_URL must be an http(s) URL');
  if (typeof getSecret !== 'function') throw new Error('getSecret is required');
  const base = apiBase.replace(/\/+$/, '');
  let secret; // cached for the life of the execution environment
  return async (event) => {
    const batchItemFailures = [];
    for (const rec of event.Records ?? []) {
      try {
        const msg = JSON.parse(rec.body);
        if (msg?.type !== 'tick') throw new Error('unknown job type');
        secret ??= await getSecret();
        const ts = String(now());
        const res = await fetchFn(`${base}/internal/jobs/run`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sarathi-timestamp': ts, 'x-sarathi-signature': sign(secret, ts, rec.body) },
          body: rec.body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(`API answered HTTP ${res.status}`);
        log({ level: 'info', messageId: rec.messageId, status: res.status });
      } catch (e) {
        // never log the message body, the secret or the signature
        log({ level: 'error', messageId: rec.messageId, error: String(e?.message).slice(0, 160) });
        batchItemFailures.push({ itemIdentifier: rec.messageId });
      }
    }
    return { batchItemFailures };
  };
}

let ready;
export const handler = (event, context) => {
  ready ??= (async () => {
    const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager'); // bundled in the Lambda Node runtime
    const client = new SecretsManagerClient({});
    return makeHandler({ apiBase: process.env.API_BASE_URL, getSecret: async () => (await client.send(new GetSecretValueCommand({ SecretId: process.env.JOB_SECRET_ARN }))).SecretString });
  })();
  return ready.then((h) => h(event, context));
};
