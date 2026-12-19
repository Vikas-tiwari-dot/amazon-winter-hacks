// HTTP wiring tests that need NO database: Prisma is mocked, so these run anywhere.
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

vi.mock('@prisma/client', () => ({
  PrismaClient: class { constructor() { return new Proxy({}, { get: () => new Proxy(() => {}, { get: () => () => {} }) }); } },
  Prisma: {},
}));
const { default: app } = await import('../../src/app.js');

describe('GET /api/health', () => {
  it('returns the success envelope', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, error: null, data: { status: 'ok' } });
  });
  it('returns a JSON 404 envelope for unknown routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
  it('rejects malformed JSON with a 400 envelope', async () => {
    const res = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('every private route requires a token', () => {
  it.each([
    ['get', '/api/customers'], ['post', '/api/sales'], ['get', '/api/expenses'], ['post', '/api/credits'], ['get', '/api/products'],
    ['post', '/api/voice/understand'], ['post', '/api/voice/confirm'], ['get', '/api/dashboard/summary'], ['get', '/api/reports/daily'],
    ['get', '/api/settings'], ['get', '/api/audit'], ['get', '/api/export'], ['delete', '/api/account'], ['get', '/api/auth/me'],
    ['post', '/api/transactions/abc/undo'], ['post', '/api/business/demo-data'],
  ])('%s %s -> 401', async (method, url) => {
    const res = await request(app)[method](url);
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });
  it('rejects a forged / invalid token', async () => {
    const res = await request(app).get('/api/customers').set('Authorization', 'Bearer not.a.token');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });
});

describe('input validation (Zod) runs before any database access', () => {
  it('register rejects a short password and bad email', async () => {
    const res = await request(app).post('/api/auth/register').send({ email: 'nope', password: '123', name: 'A', shopName: 'S' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
  it('login rejects a missing body', async () => {
    const res = await request(app).post('/api/auth/login').send({});
    expect(res.status).toBe(400);
  });
});

describe('security headers & CORS', () => {
  it('sets helmet headers and hides x-powered-by', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
  it('blocks origins that are not on the allow-list', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CORS_BLOCKED');
  });
  it('allows the configured frontend origin', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });
});
