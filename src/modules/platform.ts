import { and, asc, eq, sql } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db/client.js';
import { organizations, roles, users } from '../db/schema/index.js';
import { seed } from '../db/seed.js';
import { hashPassword } from '../lib/auth.js';
import { ctxOf } from '../lib/context.js';
import { conflict, forbidden, notFound, rule } from '../lib/errors.js';
import { HTTP_CREATED, HTTP_NO_CONTENT } from '../lib/http.js';
import { zOptText } from '../lib/zod.js';
import { auditAs } from '../middleware/audit.js';
import { documentBody } from '../openapi.js';

/**
 * Platform administration: the owner of the install creates and manages organisations (NGOs).
 * Every organisation's data is kept apart by org_id; its users sign in with its organisation code.
 */
export const platformRouter = Router();

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;
const MAX_CODE = 20;

/** Only users flagged as platform administrators may use these endpoints. */
async function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const [user] = await db.select({ flag: users.isPlatformAdmin, active: users.isActive }).from(users).where(eq(users.id, ctxOf(req).userId));
  if (!user?.active || !user.flag) throw forbidden('Only the platform administrator can manage organisations');
  next();
}
platformRouter.use(requirePlatformAdmin);

const ORG_FIELDS = {
  id: organizations.id, code: organizations.code, name: organizations.name, nameBn: organizations.nameBn, address: organizations.address,
  appTitle: organizations.appTitle, isActive: organizations.isActive, createdAt: organizations.createdAt,
  // Qualified on purpose: an unqualified "id" inside the subquery would mean u.id.
  userCount: sql<number>`(select count(*)::int from users u where u.org_id = "organizations"."id")`,
};

const orgRow = async (id: number) => {
  const [row] = await db.select(ORG_FIELDS).from(organizations).where(eq(organizations.id, id));
  if (!row) throw notFound('Organisation');
  return row;
};

platformRouter.get('/organizations', async (_req, res) => {
  const rows = await db.select(ORG_FIELDS).from(organizations).orderBy(asc(organizations.code));
  res.json({ data: rows, meta: { page: 1, pageSize: rows.length, total: rows.length } });
});

const password = z.string().min(MIN_PASSWORD, `At least ${MIN_PASSWORD} characters`).max(MAX_PASSWORD);

const createSchema = z.object({
  code: z.string().trim().min(1, 'Required').max(MAX_CODE),
  name: z.string().trim().min(1, 'Required'),
  nameBn: zOptText.optional(),
  address: zOptText.optional(),
  appTitle: zOptText.optional(),
  headOfficeCode: z.string().trim().min(1).max(MAX_CODE).optional(),
  headOfficeName: z.string().trim().min(1).optional(),
  adminUsername: z.string().trim().min(1, 'Required'),
  adminPassword: password,
  adminFullName: z.string().trim().min(1).optional(),
});
documentBody(platformRouter, 'post', '/organizations', createSchema);

platformRouter.post('/organizations', auditAs('create-organisation'), async (req, res) => {
  const body = createSchema.parse(req.body);
  const [taken] = await db.select({ id: organizations.id }).from(organizations).where(sql`lower(${organizations.code}) = lower(${body.code})`);
  if (taken) throw conflict(`Organisation code ${body.code} is already used`, 'DUPLICATE');
  const created = await seed({
    orgCode: body.code, orgName: body.name, nameBn: body.nameBn ?? null, address: body.address ?? null, appTitle: body.appTitle ?? null,
    headOfficeCode: body.headOfficeCode, headOfficeName: body.headOfficeName ?? body.name, adminUsername: body.adminUsername,
    adminPassword: body.adminPassword, adminFullName: body.adminFullName, starterBranch: false,
  });
  res.status(HTTP_CREATED).json({ data: await orgRow(created.orgId) });
});

const updateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  nameBn: zOptText.optional(),
  address: zOptText.optional(),
  appTitle: zOptText.optional(),
  isActive: z.boolean().optional(),
});
documentBody(platformRouter, 'put', '/organizations/:id', updateSchema);

platformRouter.put('/organizations/:id', auditAs('update-organisation'), async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = updateSchema.parse(req.body);
  await orgRow(id);
  if (body.isActive === false && id === ctxOf(req).orgId) throw rule('INVALID_STATE', 'You cannot deactivate your own organisation');
  await db.update(organizations).set({ ...body, updatedAt: new Date() }).where(eq(organizations.id, id));
  res.json({ data: await orgRow(id) });
});

const resetSchema = z.object({ password, username: z.string().trim().min(1).optional() });
documentBody(platformRouter, 'post', '/organizations/:id/reset-admin-password', resetSchema);

platformRouter.post('/organizations/:id/reset-admin-password', auditAs('reset-organisation-admin'), async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = resetSchema.parse(req.body);
  await orgRow(id);
  const [admin] = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(users.orgId, id), body.username ? eq(users.username, body.username) : eq(roles.isSuperAdmin, true)))
    .orderBy(asc(users.id))
    .limit(1);
  if (!admin) throw notFound('Administrator');
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(body.password), failedLoginCount: 0, lockedUntil: null, isActive: true, updatedAt: new Date() })
    .where(eq(users.id, admin.id));
  res.status(HTTP_NO_CONTENT).end();
});
