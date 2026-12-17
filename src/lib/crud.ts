import { and, asc, desc, eq, getTableColumns, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { Router, type Request } from 'express';
import type { z } from 'zod';
import { db, type DbOrTx } from '../db/client.js';
import { requireAccess } from '../middleware/auth.js';
import { ctxOf, type Ctx } from './context.js';
import { forbidden, notFound } from './errors.js';

type Row = Record<string, unknown>;
type AnyTable = PgTable & Record<string, unknown>;
const col = (table: PgTable, key: string): PgColumn | undefined => (getTableColumns(table) as Record<string, PgColumn>)[key];

export interface Relation {
  /** Foreign-key property on the row, e.g. `centerId`. */
  fk: string;
  table: PgTable;
  /** Properties copied into the embedded object. Default: id, code, name. */
  fields?: string[];
  /** Column used as `name` when the table has no `name` column. */
  nameField?: string;
}

export interface ListQuery {
  page: number;
  pageSize: number;
  all: boolean;
  sort?: string;
  order: 'asc' | 'desc';
  filterBy?: string;
  q?: string;
  raw: Record<string, string>;
}

export function parseListQuery(req: Request): ListQuery {
  const raw: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.query)) if (typeof v === 'string' && v !== '') raw[k] = v;
  const page = Math.max(1, Number.parseInt(raw.page ?? '1', 10) || 1);
  const pageSize = Math.min(500, Math.max(1, Number.parseInt(raw.pageSize ?? '10', 10) || 10));
  return {
    page,
    pageSize,
    all: raw.all === 'true',
    sort: raw.sort,
    order: raw.order === 'desc' ? 'desc' : 'asc',
    filterBy: raw.filterBy && raw.filterBy !== 'all' ? raw.filterBy : undefined,
    q: raw.q?.trim() || undefined,
    raw,
  };
}

/** Embeds small related objects (`center: {id, code, name}`) into rows with one query per relation. */
export async function attach<T extends Row>(rows: T[], relations: Record<string, Relation>, tx: DbOrTx = db): Promise<T[]> {
  for (const [name, rel] of Object.entries(relations)) {
    const ids = [...new Set(rows.map((r) => r[rel.fk]).filter((v): v is number => typeof v === 'number'))];
    const fields = rel.fields ?? ['id', 'code', 'name'];
    const map = new Map<number, Row>();
    if (ids.length) {
      const selection: Record<string, PgColumn> = {};
      for (const f of ['id', ...fields, ...(rel.nameField ? [rel.nameField] : [])]) {
        const c = col(rel.table, f);
        if (c) selection[f] = c;
      }
      const found = await tx.select(selection).from(rel.table).where(inArray(col(rel.table, 'id') as PgColumn, ids));
      for (const f of found) {
        // Every embedded object carries id, code and name, even when the table has only one of the two labels.
        if (!rel.fields) {
          if (rel.nameField) {
            f.name = f[rel.nameField] ?? null;
            delete f[rel.nameField];
          }
          f.code = f.code ?? null;
          f.name = f.name ?? f.code ?? null;
          if (f.code === null && !col(rel.table, 'code')) f.code = (f.name as string | null) ?? null;
        }
        map.set(f.id as number, f);
      }
    }
    for (const r of rows) (r as Row)[name] = map.get(r[rel.fk] as number) ?? null;
  }
  return rows;
}

export interface CrudOptions<S extends z.ZodType> {
  table: PgTable;
  /** Page keys that guard the resource (any grants read; `full` on any grants write). */
  pageKeys: string[];
  /** Page keys that grant read access only (never write). */
  readOnlyPageKeys?: string[];
  /** Master data used by selects everywhere: any signed-in user may read it (writes still need `pageKeys`). */
  publicRead?: boolean;
  /** `org`: rows of the organisation. `office`: rows of the session's offices. `global`: no tenant column. */
  scope?: 'org' | 'office' | 'global';
  schema: S;
  /** Schema for PUT; defaults to `schema`. */
  updateSchema?: z.ZodType;
  /** Column keys searched by `q`. */
  search?: string[];
  /** Column used by `dateFrom` / `dateTo`. */
  dateColumn?: string;
  defaultSort?: { key: string; order?: 'asc' | 'desc' };
  relations?: Record<string, Relation>;
  /** Which endpoints to expose. Default: all. */
  methods?: Array<'list' | 'get' | 'create' | 'update' | 'delete'>;
  /** Extra WHERE conditions built from the query string. */
  filters?: (query: Record<string, string>, ctx: Ctx) => (SQL | undefined)[];
  /** Columns never returned. */
  hidden?: string[];
  beforeCreate?: (data: z.infer<S> & Row, ctx: Ctx, tx: DbOrTx) => Promise<Row | void> | Row | void;
  beforeUpdate?: (data: Row, existing: Row, ctx: Ctx, tx: DbOrTx) => Promise<Row | void> | Row | void;
  beforeDelete?: (existing: Row, ctx: Ctx, tx: DbOrTx) => Promise<void> | void;
  afterWrite?: (row: Row, ctx: Ctx, tx: DbOrTx, op: 'create' | 'update' | 'delete') => Promise<void> | void;
  /** Post-processing of rows before they are sent (computed fields, URLs). */
  present?: (rows: Row[], ctx: Ctx) => Promise<Row[]> | Row[];
}

const RESERVED = new Set(['page', 'pageSize', 'all', 'sort', 'order', 'filterBy', 'q', 'dateFrom', 'dateTo']);

export function scopeWhere(table: PgTable, scope: 'org' | 'office' | 'global', ctx: Ctx, query: Record<string, string> = {}): SQL[] {
  const where: SQL[] = [];
  if (scope !== 'global') {
    const orgCol = col(table, 'orgId');
    if (orgCol) where.push(eq(orgCol, ctx.orgId));
  }
  if (scope === 'office') {
    const officeCol = col(table, 'officeId') as PgColumn;
    const asked = query.officeId ? Number(query.officeId) : undefined;
    if (asked !== undefined) {
      if (!ctx.officeIds.includes(asked)) throw forbidden('That office is outside your working area');
      where.push(eq(officeCol, asked));
    } else {
      where.push(inArray(officeCol, ctx.officeIds));
    }
  }
  return where;
}

export function buildCrud<S extends z.ZodType>(opts: CrudOptions<S>) {
  const { table } = opts;
  const scope = opts.scope ?? 'org';
  const columns = getTableColumns(table) as Record<string, PgColumn>;
  const idCol = columns.id as PgColumn;
  const methods = new Set(opts.methods ?? ['list', 'get', 'create', 'update', 'delete']);
  const hidden = new Set(opts.hidden ?? []);

  const strip = (rows: Row[]): Row[] => (hidden.size ? rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !hidden.has(k)))) : rows);
  const finish = async (rows: Row[], ctx: Ctx, tx: DbOrTx = db): Promise<Row[]> => {
    let out = strip(rows);
    if (opts.relations) out = await attach(out, opts.relations, tx);
    if (opts.present) out = await opts.present(out, ctx);
    return out;
  };

  async function list(ctx: Ctx, lq: ListQuery) {
    const where: (SQL | undefined)[] = scopeWhere(table, scope, ctx, lq.raw);
    for (const [k, v] of Object.entries(lq.raw)) {
      if (RESERVED.has(k) || k === 'officeId') continue;
      const c = columns[k];
      if (!c) continue;
      if (c.columnType === 'PgBoolean') where.push(eq(c, v === 'true'));
      else if (v.includes(',')) where.push(inArray(c, v.split(',')));
      else where.push(eq(c, v));
    }
    if (opts.dateColumn) {
      const dc = columns[opts.dateColumn] as PgColumn;
      if (lq.raw.dateFrom) where.push(gte(dc, lq.raw.dateFrom));
      if (lq.raw.dateTo) where.push(lte(dc, lq.raw.dateTo));
    }
    if (lq.q) {
      const keys = lq.filterBy && columns[lq.filterBy] ? [lq.filterBy] : (opts.search ?? []);
      const pattern = `%${lq.q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
      const ors = keys.map((k) => ilike(sql`${columns[k]}::text`, pattern));
      if (ors.length) where.push(or(...ors));
    }
    if (opts.filters) where.push(...opts.filters(lq.raw, ctx));
    const cond = and(...where.filter((w): w is SQL => !!w));

    const sortKey = lq.sort && columns[lq.sort] ? lq.sort : (opts.defaultSort?.key ?? 'id');
    const direction = lq.sort ? lq.order : (opts.defaultSort?.order ?? 'asc');
    const orderBy = [(direction === 'desc' ? desc : asc)(columns[sortKey] as PgColumn), asc(idCol)];

    const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)::int` }).from(table).where(cond);
    let query = db.select().from(table).where(cond).orderBy(...orderBy).$dynamic();
    if (!lq.all) query = query.limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
    const rows = (await query) as Row[];
    return {
      data: await finish(rows, ctx),
      meta: { page: lq.all ? 1 : lq.page, pageSize: lq.all ? rows.length : lq.pageSize, total },
    };
  }

  async function findRaw(ctx: Ctx, id: number, tx: DbOrTx = db): Promise<Row> {
    if (!Number.isInteger(id) || id <= 0) throw notFound();
    const [row] = (await tx.select().from(table).where(and(eq(idCol, id), ...scopeWhere(table, scope, ctx)))) as Row[];
    if (!row) throw notFound();
    return row;
  }

  async function get(ctx: Ctx, id: number) {
    const [row] = await finish([await findRaw(ctx, id)], ctx);
    return row as Row;
  }

  function stamp(data: Row, ctx: Ctx, isCreate: boolean): Row {
    const out: Row = { ...data };
    if (columns.updatedBy) out.updatedBy = ctx.userId;
    if (columns.updatedAt) out.updatedAt = new Date();
    if (isCreate) {
      if (columns.orgId && scope !== 'global') out.orgId = ctx.orgId;
      if (columns.createdBy) out.createdBy = ctx.userId;
      if (scope === 'office') {
        out.officeId = out.officeId ?? ctx.officeId;
        if (!ctx.officeIds.includes(out.officeId as number)) throw forbidden('That office is outside your working area');
      }
    } else {
      delete out.orgId;
    }
    return out;
  }

  async function create(ctx: Ctx, body: unknown) {
    const parsed = opts.schema.parse(body) as Row;
    return db.transaction(async (tx) => {
      const extra = (await opts.beforeCreate?.(parsed as z.infer<S> & Row, ctx, tx)) ?? {};
      const values = stamp({ ...parsed, ...extra }, ctx, true);
      const [row] = (await tx.insert(table).values(values as never).returning()) as Row[];
      await opts.afterWrite?.(row as Row, ctx, tx, 'create');
      const [out] = await finish([row as Row], ctx, tx);
      return out as Row;
    });
  }

  async function update(ctx: Ctx, id: number, body: unknown) {
    const parsed = (opts.updateSchema ?? opts.schema).parse(body) as Row;
    return db.transaction(async (tx) => {
      const existing = await findRaw(ctx, id, tx);
      const extra = (await opts.beforeUpdate?.(parsed, existing, ctx, tx)) ?? {};
      const values = stamp({ ...parsed, ...extra }, ctx, false);
      if (scope === 'office' && values.officeId !== undefined && !ctx.officeIds.includes(values.officeId as number)) {
        throw forbidden('That office is outside your working area');
      }
      const [row] = (await tx.update(table).set(values as never).where(eq(idCol, id)).returning()) as Row[];
      await opts.afterWrite?.(row as Row, ctx, tx, 'update');
      const [out] = await finish([row as Row], ctx, tx);
      return out as Row;
    });
  }

  async function remove(ctx: Ctx, id: number) {
    await db.transaction(async (tx) => {
      const existing = await findRaw(ctx, id, tx);
      await opts.beforeDelete?.(existing, ctx, tx);
      await tx.delete(table).where(eq(idCol, id));
      await opts.afterWrite?.(existing, ctx, tx, 'delete');
    });
  }

  function router(): Router {
    const r = Router();
    r.use(requireAccess(opts.pageKeys, opts.readOnlyPageKeys, opts.publicRead));
    if (methods.has('list')) r.get('/', async (req, res) => void res.json(await list(ctxOf(req), parseListQuery(req))));
    if (methods.has('create')) r.post('/', async (req, res) => void res.status(201).json({ data: await create(ctxOf(req), req.body) }));
    if (methods.has('get')) r.get('/:id', async (req, res) => void res.json({ data: await get(ctxOf(req), Number(req.params.id)) }));
    if (methods.has('update')) r.put('/:id', async (req, res) => void res.json({ data: await update(ctxOf(req), Number(req.params.id), req.body) }));
    if (methods.has('delete')) {
      r.delete('/:id', async (req, res) => {
        await remove(ctxOf(req), Number(req.params.id));
        res.status(204).end();
      });
    }
    return r;
  }

  return { list, get, findRaw, create, update, remove, router, finish };
}

export type { AnyTable };
