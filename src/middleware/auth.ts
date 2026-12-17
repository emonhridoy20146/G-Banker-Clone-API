import { eq } from 'drizzle-orm';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { db } from '../db/client.js';
import { auditTrail, offices, roles } from '../db/schema/index.js';
import { verifyAccessToken } from '../lib/auth.js';
import { ctxOf, type Ctx } from '../lib/context.js';
import { forbidden, unauthenticated } from '../lib/errors.js';
import { HTTP_BAD_REQUEST } from '../lib/http.js';
import { effectivePermissions, officeScope } from '../lib/permissions.js';

const ROLE_CACHE_MS = 30_000;
const BEARER = 'Bearer ';
const roleCache = new Map<number, { at: number; isSuperAdmin: boolean }>();
const officeLevelCache = new Map<number, number>();

async function isSuperAdmin(roleId: number): Promise<boolean> {
  const hit = roleCache.get(roleId);
  if (hit && Date.now() - hit.at < ROLE_CACHE_MS) return hit.isSuperAdmin;
  const [role] = await db.select({ isSuperAdmin: roles.isSuperAdmin }).from(roles).where(eq(roles.id, roleId));
  roleCache.set(roleId, { at: Date.now(), isSuperAdmin: !!role?.isSuperAdmin });
  return !!role?.isSuperAdmin;
}

async function officeLevel(officeId: number): Promise<number> {
  const hit = officeLevelCache.get(officeId);
  if (hit) return hit;
  const [o] = await db.select({ level: offices.level }).from(offices).where(eq(offices.id, officeId));
  if (!o) throw unauthenticated('Office no longer exists');
  officeLevelCache.set(officeId, o.level);
  return o.level;
}

/** Verifies the bearer token and attaches `req.ctx`. `allowNoOffice` is for the select-office step only. */
export const authenticate =
  (opts: { allowNoOffice?: boolean } = {}): RequestHandler =>
  async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith(BEARER) ? header.slice(BEARER.length) : '';
    if (!token) throw unauthenticated();
    const claims = verifyAccessToken(token);
    if (claims.office == null && !opts.allowNoOffice) throw forbidden('Select an office first');
    const officeId = claims.office ?? 0;
    const ctx: Ctx = {
      orgId: claims.org,
      userId: claims.sub,
      username: claims.name,
      roleId: claims.role,
      isSuperAdmin: await isSuperAdmin(claims.role),
      officeId,
      officeLevel: officeId ? await officeLevel(officeId) : 0,
      officeIds: officeId ? await officeScope(officeId) : [],
      permissions: await effectivePermissions(claims.org, claims.role),
      ip: req.ip,
    };
    Object.assign(req, { ctx });
    next();
  };

/** Writes one audit trail row; a failed audit write must never turn a saved change into an error. */
async function recordAudit(values: typeof auditTrail.$inferInsert): Promise<void> {
  try {
    await db.insert(auditTrail).values(values);
  } catch {
    // The change itself is already committed; losing one audit row is preferable to a misleading error.
  }
}

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ACTION: Record<string, string> = { POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete' };

/**
 * Guards a router with one or more page keys: any of them grants read access, a `full` level on any of them
 * is needed for writes. Successful writes are recorded in the audit trail.
 */
export const requirePage = (...pageKeys: string[]): RequestHandler => requireAccess(pageKeys);

/** Like `requirePage`, with extra page keys that only ever grant read access. */
export const requireAccess =
  (pageKeys: string[], readOnlyPageKeys: string[] = [], publicRead = false): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    const ctx = ctxOf(req);
    const levels = pageKeys.map((k) => ctx.permissions.get(k)).filter(Boolean);
    const canRead = publicRead || levels.length > 0 || readOnlyPageKeys.some((k) => ctx.permissions.has(k));
    if (!canRead) throw forbidden();
    if (WRITE.has(req.method)) {
      if (!levels.includes('full')) throw forbidden('This page is read-only for your role');
      const url = req.originalUrl;
      res.on('finish', () => {
        if (res.statusCode >= HTTP_BAD_REQUEST) return;
        void recordAudit({
            orgId: ctx.orgId,
            officeId: ctx.officeId || null,
            userId: ctx.userId,
            ip: ctx.ip,
            page: pageKeys[0],
            action: res.locals.auditAction ?? ACTION[req.method] ?? 'update',
            requestType: req.method,
            url,
            detail: res.locals.auditDetail ?? null,
          });
      });
    }
    next();
  };

/** Any authenticated user with an office (lookups, autocompletes, own profile). */
export const anyUser: RequestHandler = (req, _res, next) => {
  ctxOf(req);
  next();
};
