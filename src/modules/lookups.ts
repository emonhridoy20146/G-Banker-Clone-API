import { and, asc, eq, ilike, isNull, or, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/client.js';
import { geoCountries, geoDistricts, geoDivisions, geoUnions, geoUpazilas, geoVillages, lookups } from '../db/schema/index.js';
import { FIXED_LOOKUPS } from '../db/seed-data/lookups.js';
import { ctxOf, type Ctx } from '../lib/context.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { HTTP_CREATED, HTTP_NO_CONTENT } from '../lib/http.js';
import { likePattern } from '../lib/sql.js';
import { zId, zOptText, zText } from '../lib/zod.js';

const WEEKS_IN_YEAR = 53;
const MAX_TYPES_PER_CALL = 40;
const DEFAULT_SORT_ORDER = 100;
const SEARCH_LIMIT = 20;
const BROWSE_LIMIT = 2000;
/**
 * URL list names use dashes, stored list types use underscores.
 * Example: "marital-status" becomes "marital_status"; "gender" stays "gender".
 * https://regex101.com/?regex=-&flags=g&testString=marital-status
 */
const DASH = /-/g;
const dbType = (type: string): string => type.replace(DASH, '_');

async function readType(ctx: Ctx, type: string) {
  const fixed = FIXED_LOOKUPS[type];
  if (fixed) return fixed.map((f) => ({ ...f, nameBn: null }));
  if (type === 'weeks') return Array.from({ length: WEEKS_IN_YEAR }, (_, i) => ({ code: String(i + 1), name: `Week ${i + 1}`, nameBn: null }));
  return db
    .select({ code: lookups.code, name: lookups.name, nameBn: lookups.nameBn })
    .from(lookups)
    .where(and(eq(lookups.type, dbType(type)), eq(lookups.isActive, true), or(isNull(lookups.orgId), eq(lookups.orgId, ctx.orgId))))
    .orderBy(asc(lookups.sortOrder), asc(lookups.name));
}

export const lookupsRouter = Router();

lookupsRouter.get('/', async (req, res) => {
  const types = String(req.query.types ?? '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, MAX_TYPES_PER_CALL);
  const ctx = ctxOf(req);
  const entries = await Promise.all(types.map(async (t) => [t, await readType(ctx, t)] as const));
  res.json({ data: Object.fromEntries(entries) });
});
lookupsRouter.get('/:type', async (req, res) => {
  res.json({ data: await readType(ctxOf(req), req.params.type) });
});

// Organisation-specific entries of a list (administrators only).
const itemSchema = z.object({ code: zText, name: zText, nameBn: zOptText.optional(), sortOrder: z.coerce.number().int().default(DEFAULT_SORT_ORDER) });
const adminOnly = (ctx: Ctx): void => {
  if (!ctx.isSuperAdmin && ctx.permissions.get('setup.application-settings') !== 'full') throw forbidden();
};
lookupsRouter.post('/:type', async (req, res) => {
  const ctx = ctxOf(req);
  adminOnly(ctx);
  const type = dbType(req.params.type);
  if (FIXED_LOOKUPS[req.params.type]) throw conflict('This list is fixed');
  const body = itemSchema.parse(req.body);
  const [row] = await db.insert(lookups).values({ ...body, type, orgId: ctx.orgId, createdBy: ctx.userId }).returning();
  res.status(HTTP_CREATED).json({ data: row });
});
lookupsRouter.put('/:type/:code', async (req, res) => {
  const ctx = ctxOf(req);
  adminOnly(ctx);
  const body = itemSchema.omit({ code: true }).parse(req.body);
  const [row] = await db
    .update(lookups)
    .set({ ...body, updatedBy: ctx.userId, updatedAt: new Date() })
    .where(and(eq(lookups.orgId, ctx.orgId), eq(lookups.type, dbType(req.params.type)), eq(lookups.code, req.params.code)))
    .returning();
  if (!row) throw notFound('Only entries added by your organisation can be changed; this entry was');
  res.json({ data: row });
});
lookupsRouter.delete('/:type/:code', async (req, res) => {
  const ctx = ctxOf(req);
  adminOnly(ctx);
  await db.delete(lookups).where(and(eq(lookups.orgId, ctx.orgId), eq(lookups.type, dbType(req.params.type)), eq(lookups.code, req.params.code)));
  res.status(HTTP_NO_CONTENT).end();
});

// ---- Geography (cascading address selects) --------------------------------------------------------------
export const geoRouter = Router();
const levels: Array<[string, PgTable, string | null, PgTable | null]> = [
  ['countries', geoCountries, null, null],
  ['divisions', geoDivisions, 'countryId', geoCountries],
  ['districts', geoDistricts, 'divisionId', geoDivisions],
  ['upazilas', geoUpazilas, 'districtId', geoDistricts],
  ['unions', geoUnions, 'upazilaId', geoUpazilas],
  ['villages', geoVillages, 'unionId', geoUnions],
];
levels.forEach(([path, table, parentKey]) => {
  const t = table as unknown as Record<string, PgColumn>;
  geoRouter.get(`/${path}`, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const parentId = parentKey && req.query[parentKey] ? zId.parse(req.query[parentKey]) : undefined;
    if (parentKey && parentId === undefined && path !== 'divisions' && !q) {
      res.json({ data: [] });
      return;
    }
    const where: (SQL | undefined)[] = [
      parentKey && parentId !== undefined ? eq(t[parentKey] as PgColumn, parentId) : undefined,
      q ? ilike(t.name as PgColumn, likePattern(q)) : undefined,
    ];
    const rows = await db.select().from(table).where(and(...where)).orderBy(asc(t.name as PgColumn)).limit(q ? SEARCH_LIMIT : BROWSE_LIMIT);
    res.json({ data: rows });
  });
  if (parentKey && ['upazilas', 'unions', 'villages'].includes(path)) {
    geoRouter.post(`/${path}`, async (req, res) => {
      const body = z.object({ name: zText, nameBn: zOptText.optional(), code: zOptText.optional(), [parentKey]: zId }).parse(req.body);
      const [row] = await db.insert(table).values(body as never).returning();
      res.status(HTTP_CREATED).json({ data: row });
    });
  }
});
