import { and, asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/client.js';
import { centers, designations, employeeHistory, employees, geoUnions, investors, memberCategories, offices, workingAreaLogs } from '../db/schema/index.js';
import { ctxOf } from '../lib/context.js';
import { nextCounter, peekCounter } from '../lib/counters.js';
import { buildCrud } from '../lib/crud.js';
import { fieldError, rule } from '../lib/errors.js';
import { invalidateOffices } from '../lib/permissions.js';
import { autoSchema, zOptId } from '../lib/zod.js';
import { requireAccess } from '../middleware/auth.js';

// ---- Offices ----------------------------------------------------------------------------------------------
/** Office levels: 1 head office / consolidation, 2 zone, 3 area, 4 branch. */
const BRANCH_LEVEL = 4;
const CENTER_CODE_DIGITS = 4;
const PATH_KEYS = ['firstLevelId', 'secondLevelId', 'thirdLevelId'] as const;
const STRUCTURE = ['level', 'parentId', 'firstLevelId', 'secondLevelId', 'thirdLevelId', 'fourthLevelId'];
const officeSchema = autoSchema(offices, { omit: STRUCTURE }).extend({ parentId: zOptId.optional(), parentCode: z.string().trim().optional() });

const officesCrud = buildCrud({
  table: offices,
  pageKeys: ['offices.offices'],
  publicRead: true,
  scope: 'org',
  schema: officeSchema,
  updateSchema: autoSchema(offices, { omit: STRUCTURE }),
  search: ['code', 'name', 'address'],
  defaultSort: { key: 'code' },
  relations: {
    parent: { fk: 'parentId', table: offices },
    firstLevel: { fk: 'firstLevelId', table: offices },
    secondLevel: { fk: 'secondLevelId', table: offices },
    thirdLevel: { fk: 'thirdLevelId', table: offices },
    fourthLevel: { fk: 'fourthLevelId', table: offices },
    union: { fk: 'unionId', table: geoUnions },
    investor: { fk: 'investorId', table: investors },
  },
  beforeCreate: async (data, ctx, tx) => {
    const { parentId, parentCode, ...rest } = data as typeof data & { parentId?: number | null; parentCode?: string };
    let parent: typeof offices.$inferSelect | undefined;
    if (parentId) [parent] = await tx.select().from(offices).where(and(eq(offices.orgId, ctx.orgId), eq(offices.id, parentId)));
    else if (parentCode) [parent] = await tx.select().from(offices).where(and(eq(offices.orgId, ctx.orgId), eq(offices.code, parentCode)));
    if ((parentId || parentCode) && !parent) throw fieldError('parentCode', 'Parent office not found');
    if (!parent) {
      const [existingRoot] = await tx.select({ id: offices.id }).from(offices).where(and(eq(offices.orgId, ctx.orgId), eq(offices.level, 1)));
      if (existingRoot) throw fieldError('parentCode', 'Parent Code is required');
      return { ...rest, parentCode: undefined, parentId: null, level: 1, isHeadOffice: true };
    }
    if (parent.level >= BRANCH_LEVEL) throw rule('INVALID_STATE', 'A branch office cannot have child offices');
    return {
      ...rest,
      parentCode: undefined,
      parentId: parent.id,
      level: parent.level + 1,
      ...Object.fromEntries(PATH_KEYS.map((k, index) => [k, parent.level === index + 1 ? parent.id : parent[k]])),
    };
  },
  afterWrite: () => invalidateOffices(),
});

export const officesRouter = Router();
// Office lists feed selects on almost every page, so reading them only needs a session.
officesRouter.get('/tree', async (req, res) => {
  const ctx = ctxOf(req);
  const rows = await db
    .select({ id: offices.id, code: offices.code, name: offices.name, level: offices.level, parentId: offices.parentId })
    .from(offices)
    .where(eq(offices.orgId, ctx.orgId))
    .orderBy(asc(offices.level), asc(offices.code));
  type Node = (typeof rows)[number] & { children: Node[] };
  const nodes = new Map<number, Node>(rows.map((r) => [r.id, { ...r, children: [] }]));
  const all = [...nodes.values()];
  const parentOf = (n: Node): Node | undefined => (n.parentId ? nodes.get(n.parentId) : undefined);
  all.forEach((n) => parentOf(n)?.children.push(n));
  const roots = all.filter((n) => !parentOf(n));
  res.json({ data: roots });
});
officesRouter.use(officesCrud.router());

// ---- Samities (centers) -----------------------------------------------------------------------------------
const centerCode = (n: number): string => String(n).padStart(CENTER_CODE_DIGITS, '0');

export const centersCrud = buildCrud({
  table: centers,
  pageKeys: ['offices.samitys', 'offices.samitys-branch', 'offices.samity-add'],
  publicRead: true,
  scope: 'office',
  schema: autoSchema(centers, { optional: ['code'] }),
  search: ['code', 'name', 'address'],
  defaultSort: { key: 'code' },
  relations: {
    office: { fk: 'officeId', table: offices },
    employee: { fk: 'employeeId', table: employees },
    category: { fk: 'categoryId', table: memberCategories },
    location: { fk: 'locationId', table: workingAreaLogs, nameField: 'workingArea' },
  },
  beforeCreate: async (data, ctx, tx) => {
    const officeId = (data.officeId as number | undefined) ?? ctx.officeId;
    const [office] = await tx.select().from(offices).where(eq(offices.id, officeId));
    if (office?.level !== BRANCH_LEVEL) throw rule('INVALID_STATE', 'A samity can only be created in a branch office');
    return { officeId, code: centerCode(await nextCounter(tx, ctx.orgId, `center:${officeId}`, 'code')) };
  },
  beforeUpdate: (data) => {
    delete data.code;
    delete data.officeId;
  },
});

export const centersRouter = Router();
centersRouter.get('/next-code', requireAccess(['offices.samitys', 'offices.samitys-branch', 'offices.samity-add']), async (req, res) => {
  const ctx = ctxOf(req);
  const officeId = req.query.officeId ? Number(req.query.officeId) : ctx.officeId;
  res.json({ data: { code: centerCode(await peekCounter(db, ctx.orgId, `center:${officeId}`, 'code')) } });
});
centersRouter.use(centersCrud.router());

// ---- Employees --------------------------------------------------------------------------------------------
const employeesCrud = buildCrud({
  table: employees,
  pageKeys: ['offices.employees'],
  publicRead: true,
  scope: 'office',
  schema: autoSchema(employees, { required: ['address', 'gender', 'birthDate', 'joiningDate'] }).extend({ status: z.enum(['active', 'inactive']).default('active') }),
  search: ['code', 'name', 'phone'],
  defaultSort: { key: 'code' },
  relations: { office: { fk: 'officeId', table: offices }, designation: { fk: 'designationId', table: designations } },
  afterWrite: async (row, ctx, tx, op) => {
    if (op === 'create') {
      await tx.insert(employeeHistory).values({ orgId: ctx.orgId, employeeId: row.id as number, officeId: row.officeId as number, joiningDate: row.joiningDate as string, createdBy: ctx.userId });
    }
  },
});
export const employeesRouter = Router();
employeesRouter.use(employeesCrud.router());

// ---- Working area log -------------------------------------------------------------------------------------
export const workingAreaLogsCrud = buildCrud({
  table: workingAreaLogs,
  pageKeys: ['offices.working-log-info'],
  scope: 'office',
  schema: autoSchema(workingAreaLogs),
  publicRead: true,
  search: ['workingArea'],
  dateColumn: 'entryDate',
  relations: { office: { fk: 'officeId', table: offices }, program: { fk: 'programId', table: memberCategories } },
});
