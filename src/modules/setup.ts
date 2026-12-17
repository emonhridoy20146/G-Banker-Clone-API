import { and, eq, inArray, notInArray, or, type SQL } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/client.js';
import {
  accCharts, approvalCeilings, designations, holidays, investors, officeAccountMap, offices, productAccountMap, products, purposes, roles, settings,
} from '../db/schema/index.js';
import { ctxOf } from '../lib/context.js';
import { buildCrud } from '../lib/crud.js';
import { forbidden } from '../lib/errors.js';
import { HTTP_CREATED, HTTP_NO_CONTENT } from '../lib/http.js';
import { autoSchema, zId } from '../lib/zod.js';
import { requirePage } from '../middleware/auth.js';

export const productsCrud = buildCrud({
  table: products,
  pageKeys: ['setup.products'],
  publicRead: true,
  schema: autoSchema(products, {
    overrides: {
      productType: z.enum(['loan', 'savings']),
      scCalcMethod: z.enum(['F', 'D']).default('F'),
      paymentFrequency: z.enum(['D', 'W', 'M']).default('W'),
    },
  }),
  search: ['code', 'name', 'shortName', 'fullName'],
  defaultSort: { key: 'code' },
});

const investorsCrud = buildCrud({ table: investors, pageKeys: ['setup.investors'], publicRead: true, schema: autoSchema(investors), search: ['code', 'name'], defaultSort: { key: 'code' } });
const purposesCrud = buildCrud({ table: purposes, pageKeys: ['setup.purposes'], publicRead: true, schema: autoSchema(purposes), search: ['code', 'name'], defaultSort: { key: 'code' } });
const designationsCrud = buildCrud({ table: designations, pageKeys: ['setup.designation', 'offices.employees'], publicRead: true, schema: autoSchema(designations), search: ['code', 'name'], defaultSort: { key: 'code' } });
const holidaysCrud = buildCrud({
  table: holidays,
  pageKeys: ['setup.holiday-all-branch', 'setup.holidays'],
  schema: autoSchema(holidays),
  search: ['description'],
  dateColumn: 'holidayDate',
  defaultSort: { key: 'holidayDate', order: 'desc' },
  relations: { office: { fk: 'officeId', table: offices } },
});
const ceilingsCrud = buildCrud({
  table: approvalCeilings,
  pageKeys: ['setup.approve-ceilling'],
  schema: autoSchema(approvalCeilings),
  relations: { role: { fk: 'roleId', table: roles, fields: ['id', 'name'] }, product: { fk: 'productId', table: products } },
});
const productMapCrud = buildCrud({
  table: productAccountMap,
  pageKeys: ['setup.product-mapping'],
  schema: autoSchema(productAccountMap),
  defaultSort: { key: 'event' },
  relations: { product: { fk: 'productId', table: products }, debitAccount: { fk: 'debitAccountId', table: accCharts }, creditAccount: { fk: 'creditAccountId', table: accCharts } },
});

export const setupRouter = Router();
setupRouter.use('/products', productsCrud.router());
setupRouter.use('/investors', investorsCrud.router());
setupRouter.use('/purposes', purposesCrud.router());
setupRouter.use('/designations', designationsCrud.router());
setupRouter.use('/holidays', holidaysCrud.router());
setupRouter.use('/approval-ceilings', ceilingsCrud.router());
setupRouter.use('/product-account-map', productMapCrud.router());

// ---- Application settings -------------------------------------------------------------------------------
const SETTING_NOTES: Readonly<Record<string, string>> = {
  'holiday.weekly': 'Weekly holidays as day numbers, 0 = Sunday to 6 = Saturday',
  'loan.allow_dual': 'Allow a member to hold two open loans of the same product',
  'help.links': 'Links shown on the Help menu',
};
/**
 * A setting key: starts with a letter, then letters, digits, dot, dash or underscore.
 * Example: "holiday.weekly" is accepted; "9lives" and "a b" are rejected.
 * https://regex101.com/?regex=%5E%5Ba-z%5D%5Ba-z0-9_.-%5D%7B1%2C60%7D%24&flags=i&testString=holiday.weekly
 */
const SETTING_KEY = /^[a-z][a-z0-9_.-]{1,60}$/i;
const settingsRouter = Router();
settingsRouter.use(requirePage('setup.application-settings', 'setup.schedulers', 'setup.time-setup', 'setup.familygrace'));
settingsRouter.get('/', async (req, res) => {
  const rows = await db.select().from(settings).where(eq(settings.orgId, ctxOf(req).orgId));
  res.json({ data: rows.map((r) => ({ key: r.key, value: r.value, description: SETTING_NOTES[r.key] ?? null })) });
});
settingsRouter.put('/:key', async (req, res) => {
  const ctx = ctxOf(req);
  const { value } = z.object({ value: z.unknown() }).parse(req.body);
  const key = z.string().regex(SETTING_KEY).parse(req.params.key);
  await db
    .insert(settings)
    .values({ orgId: ctx.orgId, key, value, createdBy: ctx.userId, updatedBy: ctx.userId })
    .onConflictDoUpdate({ target: [settings.orgId, settings.key], set: { value, updatedBy: ctx.userId, updatedAt: new Date() } });
  res.json({ data: { key, value } });
});
setupRouter.use('/settings', settingsRouter);

// ---- Account Mapping (Set AccChart): which accounts an office may use -----------------------------------
const mapRouter = Router();
mapRouter.use(requirePage('setup.account-mapping'));
const mapBody = z.object({ officeId: zId, accountIds: z.array(zId).min(1) });

mapRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ officeId: zId, firstLevelId: zId.optional(), secondLevelId: zId.optional(), thirdLevelId: zId.optional() }).parse(req.query);
  if (!ctx.officeIds.includes(q.officeId)) throw forbidden('That office is outside your working area');
  const where: SQL[] = [eq(accCharts.orgId, ctx.orgId), eq(accCharts.isTransaction, true)];
  if (q.firstLevelId) where.push(eq(accCharts.firstId, q.firstLevelId));
  if (q.secondLevelId) where.push(eq(accCharts.secondId, q.secondLevelId));
  if (q.thirdLevelId) where.push(or(eq(accCharts.thirdId, q.thirdLevelId), eq(accCharts.id, q.thirdLevelId)) as SQL);
  const assignedIds = (await db.select({ id: officeAccountMap.accountId }).from(officeAccountMap).where(eq(officeAccountMap.officeId, q.officeId))).map((r) => r.id);
  const cols = { id: accCharts.id, code: accCharts.code, name: accCharts.name };
  const assigned = assignedIds.length ? await db.select(cols).from(accCharts).where(and(...where, inArray(accCharts.id, assignedIds))).orderBy(accCharts.code) : [];
  const available = await db.select(cols).from(accCharts).where(and(...where, assignedIds.length ? notInArray(accCharts.id, assignedIds) : undefined)).orderBy(accCharts.code);
  res.json({ data: { available, assigned } });
});
mapRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = mapBody.parse(req.body);
  if (!ctx.officeIds.includes(body.officeId)) throw forbidden('That office is outside your working area');
  const valid = await db.select({ id: accCharts.id }).from(accCharts).where(and(eq(accCharts.orgId, ctx.orgId), inArray(accCharts.id, body.accountIds)));
  if (valid.length) {
    await db.insert(officeAccountMap).values(valid.map((a) => ({ officeId: body.officeId, accountId: a.id, createdBy: ctx.userId }))).onConflictDoNothing();
  }
  res.status(HTTP_CREATED).json({ data: { added: valid.length } });
});
mapRouter.delete('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = mapBody.parse(req.body);
  if (!ctx.officeIds.includes(body.officeId)) throw forbidden('That office is outside your working area');
  await db.delete(officeAccountMap).where(and(eq(officeAccountMap.officeId, body.officeId), inArray(officeAccountMap.accountId, body.accountIds)));
  res.status(HTTP_NO_CONTENT).end();
});
setupRouter.use('/office-account-map', mapRouter);
