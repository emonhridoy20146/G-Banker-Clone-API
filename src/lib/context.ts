import type { Request } from 'express';
import { unauthenticated } from './errors.js';

export type PermissionLevel = 'readonly' | 'full';

/** Who is calling and from which office. Attached to the request by the auth middleware. */
export interface Ctx {
  orgId: number;
  userId: number;
  username: string;
  roleId: number;
  isSuperAdmin: boolean;
  /** Current office of the session. */
  officeId: number;
  officeLevel: number;
  /** Offices the session may read (current office and all offices below it). */
  officeIds: number[];
  permissions: Map<string, PermissionLevel>;
  ip?: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    ctx?: Ctx;
  }
}

export const ctxOf = (req: Request): Ctx => {
  if (!req.ctx) throw unauthenticated();
  return req.ctx;
};
