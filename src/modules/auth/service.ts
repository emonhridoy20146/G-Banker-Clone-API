import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { auditTrail, employeeOfficeMap, employees, files, offices, organizations, refreshTokens, roles, users } from '../../db/schema/index.js';
import { accessTtlSeconds, hashPassword, hashToken, newRefreshToken, signAccessToken, verifyPassword } from '../../lib/auth.js';
import { lastClosedDay, openDay } from '../../lib/businessDay.js';
import type { Ctx } from '../../lib/context.js';
import { weekdayName } from '../../lib/dates.js';
import { mapSeries } from '../../lib/async.js';
import { fieldError, forbidden, rateLimited, rule, unauthenticated } from '../../lib/errors.js';
import { allPages } from '../../lib/permissions.js';
import { storage } from '../../storage/index.js';

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Required'),
  password: z.string().min(1, 'Required'),
  officeId: z.coerce.number().int().positive().optional(),
  orgCode: z.string().trim().optional(),
});
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const MAX_ATTEMPTS_PER_MINUTE = 10;
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const MAX_USER_AGENT = 300;
export const passwordPolicy = z.string().min(MIN_PASSWORD, `Use at least ${MIN_PASSWORD} characters`).max(MAX_PASSWORD);
export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1, 'Required'), newPassword: passwordPolicy, confirmPassword: z.string() })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match' });

type User = typeof users.$inferSelect;
interface Meta {
  ip?: string;
  userAgent?: string;
}

const attempts = new Map<string, { count: number; resetAt: number }>();
function throttle(key: string): void {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + MINUTE_MS });
    return;
  }
  attempts.set(key, { ...a, count: a.count + 1 });
  if (a.count + 1 > MAX_ATTEMPTS_PER_MINUTE) throw rateLimited('Too many attempts. Try again in a minute.');
}

/** Offices a user may work in: all for super admins and users without an employee, else the mapped ones. */
export async function userOffices(user: User) {
  const [role] = await db.select().from(roles).where(eq(roles.id, user.roleId));
  const base = and(eq(offices.orgId, user.orgId), eq(offices.isActive, true));
  if (role?.isSuperAdmin || !user.employeeId) {
    return db.select({ id: offices.id, code: offices.code, name: offices.name, level: offices.level }).from(offices).where(base).orderBy(offices.level, offices.code);
  }
  const [emp] = await db.select().from(employees).where(eq(employees.id, user.employeeId));
  const mapped = await db.select({ officeId: employeeOfficeMap.officeId }).from(employeeOfficeMap).where(eq(employeeOfficeMap.employeeId, user.employeeId));
  const ids = [...new Set([...(emp ? [emp.officeId] : []), ...mapped.map((m) => m.officeId)])];
  if (!ids.length) return [];
  return db
    .select({ id: offices.id, code: offices.code, name: offices.name, level: offices.level })
    .from(offices)
    .where(and(base, inArray(offices.id, ids)))
    .orderBy(offices.level, offices.code);
}

async function issueTokens(user: User, officeId: number | null, meta: Meta) {
  const accessToken = signAccessToken({ sub: user.id, org: user.orgId, role: user.roleId, office: officeId, name: user.username });
  const refresh = newRefreshToken();
  await db.insert(refreshTokens).values({
    userId: user.id,
    officeId,
    tokenHash: refresh.hash,
    expiresAt: new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * DAY_MS),
    ip: meta.ip,
    userAgent: meta.userAgent?.slice(0, MAX_USER_AGENT),
  });
  return { accessToken, refreshToken: refresh.raw, expiresIn: accessTtlSeconds() };
}

const publicUser = async (user: User) => {
  const [role] = await db.select({ id: roles.id, name: roles.name }).from(roles).where(eq(roles.id, user.roleId));
  return { id: user.id, username: user.username, fullName: user.fullName, email: user.email, role: role ?? null, isPlatformAdmin: user.isPlatformAdmin };
};

/**
 * The same user name in several organisations and no organisation code: keep the accounts whose password fits.
 * One fit signs in to that organisation; several ask for the code; none is a wrong password.
 */
async function passwordFits<T extends { user: User }>(candidates: T[], password: string): Promise<T[]> {
  const fits = await mapSeries(candidates, async (c) => c.user.isActive && (await verifyPassword(password, c.user.passwordHash)));
  return candidates.filter((_c, index) => fits[index]);
}

export async function login(input: z.infer<typeof loginSchema>, meta: Meta) {
  throttle(`${meta.ip}:${(input.orgCode ?? '').toLowerCase()}:${input.username.toLowerCase()}`);
  const candidates = await db
    .select({ user: users, orgCode: organizations.code })
    .from(users)
    .innerJoin(organizations, eq(organizations.id, users.orgId))
    .where(and(eq(users.username, input.username), eq(organizations.isActive, true)));
  const named = input.orgCode ? candidates.filter((c) => c.orgCode.toLowerCase() === input.orgCode?.toLowerCase()) : candidates;
  const matches = named.length > 1 ? await passwordFits(named, input.password) : named;
  const invalid = unauthenticated('Invalid user name or password');
  if (matches.length > 1) throw rule('ORG_REQUIRED', 'This user name and password are used in more than one organisation. Enter the organisation code.');
  if (matches.length !== 1) {
    await hashPassword('timing-equaliser');
    throw invalid;
  }
  const user = (matches[0] as { user: User }).user;
  if (!user.isActive) throw invalid;
  if (user.lockedUntil && user.lockedUntil > new Date()) throw rateLimited('Account is temporarily locked. Try again later.');
  if (!(await verifyPassword(input.password, user.passwordHash))) {
    const failed = user.failedLoginCount + 1;
    await db
      .update(users)
      .set({ failedLoginCount: failed, lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * MINUTE_MS) : null })
      .where(eq(users.id, user.id));
    throw invalid;
  }
  const available = await userOffices(user);
  if (!available.length) throw forbidden('No office is assigned to this user');
  let officeId: number | null = null;
  if (input.officeId) {
    if (!available.some((o) => o.id === input.officeId)) throw forbidden('That office is not assigned to you');
    officeId = input.officeId;
  } else if (available.length === 1) {
    officeId = (available[0] as { id: number }).id;
  }
  await db.update(users).set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, user.id));
  await db.insert(auditTrail).values({ orgId: user.orgId, officeId, userId: user.id, ip: meta.ip, page: 'login', action: 'login', requestType: 'POST', url: '/auth/login' });
  const [organization] = await db.select({ id: organizations.id, code: organizations.code, name: organizations.name }).from(organizations).where(eq(organizations.id, user.orgId));
  return { ...(await issueTokens(user, officeId, meta)), user: await publicUser(user), organization: organization ?? null, offices: available, needsOfficeSelection: officeId === null };
}

export async function selectOffice(ctx: Ctx, officeId: number, meta: Meta) {
  const [user] = await db.select().from(users).where(eq(users.id, ctx.userId));
  if (!user?.isActive) throw unauthenticated();
  const available = await userOffices(user);
  if (!available.some((o) => o.id === officeId)) throw forbidden('That office is not assigned to you');
  return { ...(await issueTokens(user, officeId, meta)), user: await publicUser(user), offices: available, needsOfficeSelection: false };
}

export async function myOffices(ctx: Ctx) {
  const [user] = await db.select().from(users).where(eq(users.id, ctx.userId));
  if (!user?.isActive) throw unauthenticated();
  return userOffices(user);
}

export async function refresh(rawToken: string, meta: Meta) {
  const hash = hashToken(rawToken);
  const [row] = await db
    .select()
    .from(refreshTokens)
    .where(and(eq(refreshTokens.tokenHash, hash), isNull(refreshTokens.revokedAt), gt(refreshTokens.expiresAt, new Date())));
  if (!row) throw unauthenticated('Session expired. Please log in again.');
  const [found] = await db
    .select({ user: users, orgActive: organizations.isActive })
    .from(users)
    .innerJoin(organizations, eq(organizations.id, users.orgId))
    .where(eq(users.id, row.userId));
  const user = found?.user;
  if (!user?.isActive || !found?.orgActive) throw unauthenticated();
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.id, row.id));
  return issueTokens(user, row.officeId, meta);
}

export async function logout(rawToken: string): Promise<void> {
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.tokenHash, hashToken(rawToken)));
}

export async function me(ctx: Ctx) {
  const [user] = await db.select().from(users).where(eq(users.id, ctx.userId));
  if (!user) throw unauthenticated();
  const [org] = await db.select().from(organizations).where(eq(organizations.id, ctx.orgId));
  const [office] = await db.select({ id: offices.id, code: offices.code, name: offices.name, level: offices.level }).from(offices).where(eq(offices.id, ctx.officeId));
  let logoUrl: string | null = null;
  if (org?.logoFileId) {
    const [f] = await db.select().from(files).where(eq(files.id, org.logoFileId));
    if (f) logoUrl = await storage().url(f.storageKey);
  }
  const open = await openDay(db, ctx.officeId);
  const last = await lastClosedDay(ctx.officeId);
  const transactionDate = open?.businessDate ?? last?.businessDate ?? null;
  return {
    user: await publicUser(user),
    organization: {
      id: org?.id,
      code: org?.code,
      name: org?.name,
      nameBn: org?.nameBn,
      appTitle: org?.appTitle ?? env.APP_NAME,
      logoUrl,
      copyright: `Copyright © ${org?.name ?? env.APP_NAME} ${new Date().getFullYear()}`,
    },
    office: office ?? null,
    businessDay: {
      transactionDate,
      weekday: transactionDate ? weekdayName(transactionDate) : null,
      lastDayEnd: last?.businessDate ?? null,
      status: dayStatus(!!open, !!last),
      autoVouchersGenerated: !!open?.autoVouchersAt,
      ledgerPosted: !!open?.ledgerPostedAt,
    },
  };
}

const dayStatus = (isOpen: boolean, hasClosedDay: boolean): string => {
  if (isOpen) return 'open';
  return hasClosedDay ? 'closed' : 'not_started';
};

interface MenuNode {
  key: string;
  name: string;
  route: string | null;
  level: string;
  reportSlug?: string;
  children: MenuNode[];
}

/** Sidebar tree filtered by the session's permissions. */
export async function menu(ctx: Ctx): Promise<MenuNode[]> {
  const all = (await allPages()).filter((p) => p.inSidebar && ctx.permissions.has(p.key));
  const ordered = [...all].sort((a, b) => a.depth - b.depth || a.sortOrder - b.sortOrder);
  // A menu without a route and without visible children is noise, so it is left out.
  const build = (isChild: (p: (typeof all)[number]) => boolean): MenuNode[] =>
    ordered
      .filter(isChild)
      .map((p) => ({ key: p.key, name: p.name, route: p.route, level: ctx.permissions.get(p.key) ?? 'readonly', ...(p.reportSlug ? { reportSlug: p.reportSlug } : {}), children: build((c) => c.parentKey === p.key) }))
      .filter((n) => n.route !== null || n.children.length > 0);
  const order = new Map((await allPages()).filter((p) => p.depth === 1).map((p, i) => [p.key, i]));
  return build((p) => p.depth === 1).sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
}

export async function changePassword(ctx: Ctx, input: z.infer<typeof changePasswordSchema>): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, ctx.userId));
  if (!user) throw unauthenticated();
  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) throw fieldError('currentPassword', 'Current password is not correct');
  await db.update(users).set({ passwordHash: await hashPassword(input.newPassword), updatedAt: new Date(), updatedBy: ctx.userId }).where(eq(users.id, user.id));
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, user.id), isNull(refreshTokens.revokedAt)));
}
