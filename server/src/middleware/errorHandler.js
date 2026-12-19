import { ZodError } from 'zod';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';

export class AppError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra; // optional machine-readable details (e.g. candidate list)
  }
}

export const badRequest = (msg, code = 'BAD_REQUEST', extra) => new AppError(400, code, msg, extra);
export const unauthorized = (msg = 'Please log in again.', code = 'UNAUTHORIZED') => new AppError(401, code, msg);
export const forbidden = (msg = 'Not allowed.', code = 'FORBIDDEN') => new AppError(403, code, msg);
export const notFound = (msg = 'Not found.', code = 'NOT_FOUND') => new AppError(404, code, msg);
export const conflict = (msg, code = 'CONFLICT', extra) => new AppError(409, code, msg, extra);

const fail = (res, status, code, message, extra) =>
  res.status(status).json({ success: false, data: null, error: { code, message, ...(extra ? { details: extra } : {}) } });

export function notFoundHandler(req, res) {
  fail(res, 404, 'NOT_FOUND', `Route ${req.method} ${req.path} not found`);
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof ZodError) {
    return fail(res, 400, 'VALIDATION_ERROR', err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  if (err instanceof AppError) return fail(res, err.status, err.code, err.message, err.extra);
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'INVALID_JSON', 'Request body is not valid JSON');
  if (err.message === 'Origin not allowed by CORS') return fail(res, 403, 'CORS_BLOCKED', 'Origin not allowed');
  if (err.code === 'P2002') return fail(res, 409, 'DUPLICATE', 'Ye record pehle se maujood hai (duplicate).');
  if (err.code === 'P2025') return fail(res, 404, 'NOT_FOUND', 'Record nahi mila.');

  logger.error({ err }, 'Unhandled error');
  fail(res, 500, 'INTERNAL_ERROR', env.isProd ? 'Kuch gadbad ho gayi. Dobara try karein.' : err.message);
}
