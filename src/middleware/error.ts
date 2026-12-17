import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_INTERNAL_ERROR, HTTP_NOT_FOUND, HTTP_UNPROCESSABLE } from '../lib/http.js';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(HTTP_NOT_FOUND).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
};

interface PgError {
  code?: string;
  constraint?: string;
  detail?: string;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(HTTP_BAD_REQUEST).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }
  // Drizzle wraps driver errors; the Postgres error is the cause.
  const pg = ((err as { cause?: PgError }).cause ?? err) as PgError;
  if (pg?.code === '23505') {
    res.status(HTTP_CONFLICT).json({ error: { code: 'DUPLICATE', message: 'A record with the same code already exists', details: [{ message: pg.detail ?? '' }] } });
    return;
  }
  if (pg?.code === '23503') {
    res.status(HTTP_CONFLICT).json({ error: { code: 'IN_USE', message: 'This record is used by other records and cannot be removed, or a referenced record does not exist' } });
    return;
  }
  if (pg?.code === '23514') {
    res.status(HTTP_UNPROCESSABLE).json({ error: { code: 'BUSINESS_RULE', message: 'The values break a data rule', details: [{ rule: 'INVALID_STATE', message: pg.constraint ?? '' }] } });
    return;
  }
  if ((err as { type?: string }).type === 'entity.parse.failed') {
    res.status(HTTP_BAD_REQUEST).json({ error: { code: 'VALIDATION_ERROR', message: 'Malformed JSON body' } });
    return;
  }
  if ((err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
    res.status(HTTP_BAD_REQUEST).json({ error: { code: 'VALIDATION_ERROR', message: 'File is too large', details: [{ path: 'file', message: 'File is too large' }] } });
    return;
  }
  req.log?.error({ err }, 'Unhandled error');
  res.status(HTTP_INTERNAL_ERROR).json({
    error: { code: 'INTERNAL', message: 'Something went wrong! Please contact your administrator.', ...(env.isProd ? {} : { details: [{ message: String((err as Error)?.message ?? err) }] }) },
  });
};
