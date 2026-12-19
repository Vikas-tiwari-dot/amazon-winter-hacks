// Amazon SQS sender. Install for AWS mode:  npm i @aws-sdk/client-sqs
import { IntegrationError, classifyAwsError } from '../errors.js';
import { withRetry } from '../retry.js';

async function defaultFactory(region) {
  let sdk;
  try { sdk = await import('@aws-sdk/client-sqs'); } catch (e) {
    throw new IntegrationError('queue', 'sdk_missing', 'AWS mode needs the package @aws-sdk/client-sqs (run: npm i @aws-sdk/client-sqs).', { cause: e });
  }
  return { client: new sdk.SQSClient({ region }), SendMessageCommand: sdk.SendMessageCommand, GetQueueAttributesCommand: sdk.GetQueueAttributesCommand };
}

export function createSqsQueue({ region, queueUrl, factory = defaultFactory, retries = 2, sleep } = {}) {
  if (!queueUrl) throw new IntegrationError('queue', 'unconfigured', 'SQS_QUEUE_URL is required');
  let ready;
  const get = () => (ready ??= factory(region));
  return {
    provider: 'sqs', isMock: false,
    async send(body) {
      const { client, SendMessageCommand } = await get();
      // classify INSIDE the retried function so throttling/5xx are recognised as retryable
      return withRetry(async () => {
        try { return { id: (await client.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(body) }))).MessageId }; }
        catch (e) { throw classifyAwsError('queue', e); }
      }, { retries, sleep });
    },
    async ping() {
      const { client, GetQueueAttributesCommand } = await get();
      try { await client.send(new GetQueueAttributesCommand({ QueueUrl: queueUrl, AttributeNames: ['QueueArn'] })); return true; }
      catch (e) { throw classifyAwsError('queue', e); }
    },
  };
}
