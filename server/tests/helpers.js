import request from 'supertest';
import { prisma } from '../src/config/prisma.js';

const { default: app } = await import('../src/app.js');
export { app, prisma };

export async function resetDb() {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "Business" CASCADE');
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "IdempotencyKey", "SecurityEvent"');
  const { ensureSystemFlags } = await import('../src/config/bootstrap.js');
  await ensureSystemFlags();
}

// Thin authenticated client around supertest.
export function client(token) {
  const h = (r) => (token ? r.set('Authorization', `Bearer ${token}`) : r);
  return {
    get: (u) => h(request(app).get(u)),
    post: (u, b) => h(request(app).post(u)).send(b ?? {}),
    put: (u, b) => h(request(app).put(u)).send(b ?? {}),
    patch: (u, b) => h(request(app).patch(u)).send(b ?? {}),
    del: (u, b) => h(request(app).delete(u)).send(b ?? {}),
  };
}

let n = 0;
export async function signup(label = 'a') {
  n += 1;
  const email = `${label}${n}@test.example`;
  const res = await request(app).post('/api/auth/register').send({ email, password: 'Password@123', name: `Owner ${label}`, shopName: `Shop ${label}` });
  if (res.status !== 201) throw new Error(`signup failed: ${JSON.stringify(res.body)}`);
  const { accessToken, refreshToken, user } = res.body.data;
  return { email, token: accessToken, refreshToken, businessId: user.businessId, userId: user.id, api: client(accessToken) };
}

// SARATHI 2.0 helpers: add a staff/other-role member to a business owned by `owner`, and log them in.
export async function addMember(owner, role, label = role.toLowerCase()) {
  n += 1;
  const email = `${label}${n}@test.example`;
  const res = await owner.api.post('/api/members', { email, name: `${role} ${n}`, role, password: 'Password@123' });
  if (res.status !== 201) throw new Error(`addMember failed: ${JSON.stringify(res.body)}`);
  const login = await request(app).post('/api/auth/login').send({ email, password: 'Password@123' });
  return { email, role, membershipId: res.body.data.id, token: login.body.data.accessToken, userId: login.body.data.user.id, api: client(login.body.data.accessToken) };
}
export const idem = () => ({ 'Idempotency-Key': `k-${Math.random().toString(36).slice(2)}-${Date.now()}` });
export const mkCustomer = async (api, name, extra = {}) => (await api.post('/api/customers', { name, ...extra })).body.data;
export const mkProduct = async (api, body) => (await api.post('/api/products', body)).body.data;
export const credit = (api, customerId, amount) => api.post('/api/credits', { customerId, amount });
export const say = (api, text, sessionId = 'session-0001', extra = {}) => api.post('/api/voice/understand', { text, sessionId, ...extra });
export const outstanding = async (api, id) => Number((await api.get(`/api/customers/${id}`)).body.data.outstanding);
