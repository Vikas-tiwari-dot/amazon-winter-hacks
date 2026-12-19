import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const make = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => env.isTest,
    handler: (req, res) =>
      res.status(429).json({ success: false, data: null, error: { code: 'RATE_LIMITED', message } }),
  });

export const baseLimiter = make(60_000, 300, 'Bahut zyada requests. Thodi der baad try karein.');
export const authLimiter = make(15 * 60_000, 30, 'Bahut zyada login attempts. 15 minute baad try karein.');
export const voiceLimiter = make(60_000, 60, 'Voice requests bahut tez hain. Thoda ruk kar try karein.');
export const heavyLimiter = make(60_000, 6, 'Ye operation bhaari hai. Thodi der baad try karein.');
export const aiLimiter = make(60_000, 30, 'AI requests bahut tez hain. Thoda ruk kar try karein.');
