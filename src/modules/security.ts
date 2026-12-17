import { and, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/client.js';
import { auditTrail, correctionLogs, employeeOfficeMap, employees, offices, orgPages, pages, rolePermissions, roles, users } from '../db/schema/index.js';
import { hashPassword } from '../lib/auth.js';
import { ctxOf, type Ctx } from '../lib/context.js';
import { buildCrud, parseListQuery } from '../lib/crud.js';
import { addDays } from '../lib/dates.js';
import { fieldError, forbidden, notFound, rule } from '../lib/errors.js';
import { HTTP_NO_CONTENT } from '../lib/http.js';
import { allPages, invalidatePermissions } from '../lib/permissions.js';
import { autoSchema, zId, zOptId, zOptText, zText } from '../lib/zod.js';
import { requirePage } from '../middleware/auth.js';
import { passwordPolicy } from './auth/service.js';

type Row = Record<string, unknown>;
const MAX_PAGE_KEYS = 2000;
const SCREEN_DEPTH = 2;
export const securityRouter = Router();

// ---- Organization Wise Page Permission --------------------------------------------------------------------
const orgPagesGuard = requirePage('security.organization-wise-page-permission');
securityRouter.get('/pages', requirePage('security.organization-wise-page-permission', 'security.security-permission'), async (_req, res) => {
  res.json({ data: await allPages() });
});
securityRouter.get('/org-pages', orgPagesGuard, async (req, res) => {
  const ctx = ctxOf(req);
  const rows = await db.select({ key: pages.key }).from(orgPages).innerJoin(pages, eq(pages.id, orgPages.pageId)).where(eq(orgPages.orgId, ctx.orgId));
  res.json({ data: { pageKeys: rows.map((r) => r.key) } });
});
securityRouter.put('/org-pages', orgPagesGuard, async (req, res) => {
  const ctx = ctxOf(req);
  const { pageKeys } = z.object({ pageKeys: z.array(z.string()).max(MAX_PAGE_KEYS) }).parse(req.body);
  const wanted = (await allPages()).filter((p) => p.depth === SCREEN_DEPTH && pageKeys.includes(p.key));
  await db.transaction(async (tx) => {
    await tx.delete(orgPages).where(eq(orgPages.orgId, ctx.orgId));
    if (wanted.length) await tx.insert(orgPages).values(wanted.map((p) => ({ orgId: ctx.orgId, pageId: p.id })));
  });
  invalidatePermissions();
  res.json({ data: { pageKeys: wanted.map((p) => p.key) } });
});

// ---- Roles and Role Permission Setup ----------------------------------------------------------------------
const rolesCrud = buildCrud({
  table: roles,
  pageKeys: ['security.security-permission'],
  readOnlyPageKeys: ['security.user-list'],
  schema: z.object({ name: zText }),
  search: ['name'],
  defaultSort: { key: 'name' },
  beforeUpdate: (_d, existing) => {
    if (existing.isSuperAdmin) throw rule('INVALID_STATE', 'The Super Admin role cannot be changed');
  },
  beforeDelete: (existing) => {
    if (existing.isSystem) throw rule('INVALID_STATE', 'Built-in roles cannot be deleted');
  },
  afterWrite: () => invalidatePermissions(),
});
export const rolesRouter = rolesCrud.router();

const permGuard = requirePage('security.security-permission');
securityRouter.get('/roles/:id/permissions', permGuard, async (req, res) => {
  const ctx = ctxOf(req);
  const role = await rolesCrud.findRaw(ctx, Number(req.params.id));
  const granted = new Map((await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, role.id as number))).map((r) => [r.pageId, r.level]));
  const data = (await allPages())
    .filter((p) => p.depth >= SCREEN_DEPTH)
    .map((p) => ({ pageKey: p.key, name: p.name, menu: p.menu, parentKey: p.parentKey, depth: p.depth, selected: role.isSuperAdmin ? true : granted.has(p.id), level: role.isSuperAdmin ? 'full' : (granted.get(p.id) ?? 'readonly') }));
  res.json({ data });
});
securityRouter.put('/roles/:id/permissions', permGuard, async (req, res) => {
  const ctx = ctxOf(req);
  const role = await rolesCrud.findRaw(ctx, Number(req.params.id));
  if (role.isSuperAdmin) throw rule('INVALID_STATE', 'The Super Admin role always has every permission');
  const { permissions } = z.object({ permissions: z.array(z.object({ pageKey: z.string(), level: z.enum(['readonly', 'full']) })).max(MAX_PAGE_KEYS) }).parse(req.body);
  const byKey = new Map((await allPages()).filter((p) => p.depth >= SCREEN_DEPTH).map((p) => [p.key, p.id]));
  const values = permissions.filter((p) => byKey.has(p.pageKey)).map((p) => ({ roleId: role.id as number, pageId: byKey.get(p.pageKey) as number, level: p.level }));
  await db.transaction(async (tx) => {
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id as number));
    if (values.length) await tx.insert(rolePermissions).values(values).onConflictDoNothing();
  });
  invalidatePermissions();
  res.json({ data: { saved: values.length } });
});

// ---- Login users ------------------------------------------------------------------------------------------
const userBase = z.object({
  username: zText.optional(),
  userName: zText.optional(),
  fullName: zText.optional(),
  email: zOptText.optional(),
  roleId: zId,
  employeeId: zOptId.optional(),
  isActive: z.boolean().optional(),
});
const usersCrud = buildCrud({
  table: users,
  pageKeys: ['security.user-list'],
  schema: userBase.extend({ password: passwordPolicy, confirmPassword: z.string().optional() }),
  updateSchema: userBase.extend({ password: passwordPolicy.optional(), confirmPassword: z.string().optional() }),
  hidden: ['passwordHash', 'failedLoginCount', 'lockedUntil'],
  search: ['username', 'fullName', 'email'],
  defaultSort: { key: 'username' },
  relations: { role: { fk: 'roleId', table: roles, fields: ['id', 'name'] }, employee: { fk: 'employeeId', table: employees } },
  beforeCreate: async (data, ctx, tx) => prepareUser(data as Row, ctx, tx as typeof db, true),
  beforeUpdate: async (data, existing, ctx, tx) => {
    if (existing.id === ctx.userId && data.isActive === false) throw rule('INVALID_STATE', 'You cannot deactivate your own login');
    return prepareUser(data, ctx, tx as typeof db, false);
  },
  beforeDelete: (existing, ctx) => {
    if (existing.id === ctx.userId) throw rule('INVALID_STATE', 'You cannot delete your own login');
  },
});

async function prepareUser(data: Row, ctx: Ctx, tx: typeof db, isCreate: boolean): Promise<Row> {
  const out: Row = {};
  const loginName = (data.username ?? data.userName) as string | undefined;
  if (data.password !== undefined) {
    if (data.confirmPassword !== undefined && data.confirmPassword !== data.password) throw fieldError('confirmPassword', 'Passwords do not match');
    out.passwordHash = await hashPassword(data.password as string);
  }
  const [role] = await tx.select().from(roles).where(and(eq(roles.id, data.roleId as number), eq(roles.orgId, ctx.orgId)));
  if (!role) throw fieldError('roleId', 'Role not found');
  if (role.isSuperAdmin && !ctx.isSuperAdmin) throw forbidden('Only a Super Admin can assign the Super Admin role');
  if (data.employeeId) {
    const [emp] = await tx.select().from(employees).where(and(eq(employees.id, data.employeeId as number), eq(employees.orgId, ctx.orgId)));
    if (!emp) throw fieldError('employeeId', 'Employee not found');
    // The login name of an employee is the employee code.
    if (isCreate) {
      out.username = loginName ?? emp.code;
      out.fullName = data.fullName ?? emp.name;
    }
  }
  if (isCreate && !(out.username ?? loginName)) throw fieldError('username', 'Required');
  if (isCreate && !(out.fullName ?? data.fullName)) throw fieldError('fullName', 'Required');
  return { ...out, ...(loginName ? { username: loginName } : {}), password: undefined, confirmPassword: undefined, userName: undefined };
}
export const usersRouter = Router();
usersRouter.post('/:id/reset-password', requirePage('security.user-list'), async (req, res) => {
  const ctx = ctxOf(req);
  const existing = await usersCrud.findRaw(ctx, Number(req.params.id));
  const { password } = z.object({ password: passwordPolicy }).parse(req.body);
  await db.update(users).set({ passwordHash: await hashPassword(password), failedLoginCount: 0, lockedUntil: null, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(users.id, existing.id as number));
  res.status(HTTP_NO_CONTENT).end();
});
usersRouter.use(usersCrud.router());

// ---- Employee Office Mapping ------------------------------------------------------------------------------
const mapGuard = requirePage('security.employee-office-mapping');
securityRouter.get('/employee-office-map', mapGuard, async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ employeeCode: zText, areaId: zId.optional(), zoneId: zId.optional() }).parse(req.query);
  const [employee] = await db.select({ id: employees.id, code: employees.code, name: employees.name, officeId: employees.officeId }).from(employees).where(and(eq(employees.orgId, ctx.orgId), eq(employees.code, q.employeeCode)));
  if (!employee) throw notFound('Employee');
  const assigned = new Set((await db.select().from(employeeOfficeMap).where(eq(employeeOfficeMap.employeeId, employee.id))).map((r) => r.officeId));
  const where: SQL[] = [eq(offices.orgId, ctx.orgId)];
  if (q.areaId) where.push(sql`(${offices.thirdLevelId} = ${q.areaId} or ${offices.id} = ${q.areaId})`);
  else if (q.zoneId) where.push(sql`(${offices.secondLevelId} = ${q.zoneId} or ${offices.id} = ${q.zoneId})`);
  const list = await db.select({ id: offices.id, code: offices.code, name: offices.name, level: offices.level }).from(offices).where(and(...where)).orderBy(offices.level, offices.code);
  res.json({ data: { employee, offices: list.map((o) => ({ ...o, assigned: assigned.has(o.id) })) } });
});
securityRouter.put('/employee-office-map', mapGuard, async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ employeeCode: zText, officeIds: z.array(zId), scopeOfficeIds: z.array(zId).optional() }).parse(req.body);
  const [employee] = await db.select().from(employees).where(and(eq(employees.orgId, ctx.orgId), eq(employees.code, body.employeeCode)));
  if (!employee) throw notFound('Employee');
  const valid = body.officeIds.length ? await db.select({ id: offices.id }).from(offices).where(and(eq(offices.orgId, ctx.orgId), inArray(offices.id, body.officeIds))) : [];
  await db.transaction(async (tx) => {
    // `scopeOfficeIds` = the offices that were on screen; only those are replaced. Without it, everything is.
    const scope = body.scopeOfficeIds?.length ? inArray(employeeOfficeMap.officeId, body.scopeOfficeIds) : undefined;
    await tx.delete(employeeOfficeMap).where(and(eq(employeeOfficeMap.employeeId, employee.id), scope));
    if (valid.length) await tx.insert(employeeOfficeMap).values(valid.map((o) => ({ employeeId: employee.id, officeId: o.id, createdBy: ctx.userId }))).onConflictDoNothing();
  });
  res.json({ data: { assigned: valid.length } });
});

// ---- Audit Trail and the five correction logs -------------------------------------------------------------
export const auditTrailRouter = Router();
auditTrailRouter.get('/', requirePage('security.audit-trail'), async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const where = and(
    eq(auditTrail.orgId, ctx.orgId),
    lq.raw.dateFrom ? gte(auditTrail.at, new Date(`${lq.raw.dateFrom}T00:00:00Z`)) : undefined,
    lq.raw.dateTo ? lte(auditTrail.at, new Date(`${addDays(lq.raw.dateTo, 1)}T00:00:00Z`)) : undefined,
    lq.raw.action ? eq(auditTrail.action, lq.raw.action) : undefined,
    lq.raw.userId ? eq(auditTrail.userId, Number(lq.raw.userId)) : undefined,
  );
  const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)::int` }).from(auditTrail).where(where);
  const rows = await db
    .select({
      id: auditTrail.id, date: auditTrail.at, ip: auditTrail.ip, user: users.username, page: auditTrail.page, action: auditTrail.action,
      requestType: auditTrail.requestType, url: auditTrail.url, officeCode: offices.code, detail: auditTrail.detail,
    })
    .from(auditTrail)
    .leftJoin(users, eq(users.id, auditTrail.userId))
    .leftJoin(offices, eq(offices.id, auditTrail.officeId))
    .where(where)
    .orderBy(desc(auditTrail.at))
    .limit(lq.pageSize)
    .offset((lq.page - 1) * lq.pageSize);
  res.json({ data: rows, meta: { page: lq.page, pageSize: lq.pageSize, total } });
});

const LOG_KINDS: Record<string, { kind: string; page: string }> = {
  accounts: { kind: 'accounts', page: 'audit-log.accounts-log' },
  members: { kind: 'members', page: 'audit-log.member-correc-log' },
  disbursements: { kind: 'disbursements', page: 'audit-log.disburse-correc-log' },
  'loan-installments': { kind: 'loan_installments', page: 'audit-log.loaninst-correc-log' },
  'savings-installments': { kind: 'savings_installments', page: 'audit-log.savinginsinst-correc-log' },
};
export const auditLogsRouter = Router();
auditLogsRouter.get('/:slug', async (req, res) => {
  const ctx = ctxOf(req);
  const def = LOG_KINDS[req.params.slug];
  if (!def) throw notFound('Log');
  if (!ctx.permissions.has(def.page)) throw forbidden();
  const lq = parseListQuery(req);
  const officeId = lq.raw.officeId ? Number(lq.raw.officeId) : undefined;
  const where = and(
    eq(correctionLogs.orgId, ctx.orgId),
    eq(correctionLogs.kind, def.kind),
    officeId && ctx.officeIds.includes(officeId) ? eq(correctionLogs.officeId, officeId) : inArray(correctionLogs.officeId, ctx.officeIds),
    lq.raw.dateFrom ? gte(correctionLogs.createdAt, new Date(`${lq.raw.dateFrom}T00:00:00Z`)) : undefined,
    lq.raw.dateTo ? lte(correctionLogs.createdAt, new Date(`${addDays(lq.raw.dateTo, 1)}T00:00:00Z`)) : undefined,
    lq.raw.userId ? eq(correctionLogs.userId, Number(lq.raw.userId)) : undefined,
  );
  const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)::int` }).from(correctionLogs).where(where);
  const rows = await db
    .select({
      id: correctionLogs.id, officeCode: offices.code, officeName: offices.name, userCode: users.username, userName: users.fullName,
      businessDate: correctionLogs.businessDate, createdAt: correctionLogs.createdAt, before: correctionLogs.before, after: correctionLogs.after,
    })
    .from(correctionLogs)
    .leftJoin(users, eq(users.id, correctionLogs.userId))
    .leftJoin(offices, eq(offices.id, correctionLogs.officeId))
    .where(where)
    .orderBy(desc(correctionLogs.createdAt))
    .limit(lq.pageSize)
    .offset((lq.page - 1) * lq.pageSize);
  res.json({ data: rows, meta: { page: lq.page, pageSize: lq.pageSize, total } });
});

export { autoSchema };
