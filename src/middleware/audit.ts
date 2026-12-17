import type { RequestHandler } from 'express';

/** Names the action recorded in the audit trail for a route (default is create / update / delete). */
export const auditAs =
  (action: string): RequestHandler =>
  (_req, res, next) => {
    Object.assign(res.locals, { auditAction: action });
    next();
  };
