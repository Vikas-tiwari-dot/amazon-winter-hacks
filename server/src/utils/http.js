export const ok = (res, data, status = 200) => res.status(status).json({ success: true, data, error: null });
// Client-generated key for one user intent; reused on retries so a retried request can never write twice.
export const idemKey = (req) => req.get('idempotency-key') || undefined;
