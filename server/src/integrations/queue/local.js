// In-process job queue for development. NOT durable: jobs are lost on restart; the DB-backed JobRun table is what keeps
// scheduled work idempotent. Explicitly a development substitute for SQS.
export function createLocalQueue() {
  const items = [];
  return {
    provider: 'local', isMock: true,
    async send(body) { items.push({ id: `local-${items.length + 1}`, body }); return { id: items[items.length - 1].id }; },
    async drain(handler) { let n = 0; while (items.length) { await handler(items.shift().body); n += 1; } return n; },
    size: () => items.length,
  };
}
