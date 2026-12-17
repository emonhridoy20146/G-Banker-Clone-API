import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db, type DbOrTx } from '../../db/client.js';
import {
  accCharts, accNotes, batchPostings, budgetParticulars, budgets, correctionLogs, offices, officeAccountMap, products, targetAchievements, voucherLines, vouchers,
} from '../../db/schema/index.js';
import { markDayDirty, requireOpenDay } from '../../lib/businessDay.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { attach, buildCrud, parseListQuery } from '../../lib/crud.js';
import { fieldError, forbidden, notFound, rule } from '../../lib/errors.js';
import { HTTP_CREATED, HTTP_NO_CONTENT } from '../../lib/http.js';
import { D, m } from '../../lib/money.js';
import { likePattern } from '../../lib/sql.js';
import { mapSeries } from '../../lib/async.js';
import { autoSchema, zDate, zId, zMoney, zOptId, zOptText, zText } from '../../lib/zod.js';
import { requireAccess, requirePage } from '../../middleware/auth.js';
import { createVoucher, replaceVoucher, type VoucherLineInput } from './vouchers.service.js';

type Row = Record<string, unknown>;
const P = 'accounts.account-entries';
const MAX_ACCOUNT_LEVEL = 5;
const SEARCH_LIMIT = 30;
const BANK_SEARCH_LIMIT = 200;
const BATCH_PAGE_SIZE = 350;
const MAX_BATCH_ROWS = 1000;

// ---- Chart of accounts ------------------------------------------------------------------------------------
const STRUCTURE = ['level', 'parentId', 'firstId', 'secondId', 'thirdId', 'fourthId', 'fifthId'];
const chartSchema = autoSchema(accCharts, { omit: STRUCTURE }).extend({ parentId: zOptId.optional(), parentCode: zOptText.optional() });
const PATH_KEYS = ['firstId', 'secondId', 'thirdId', 'fourthId', 'fifthId'] as const;

const chartsCrud = buildCrud({
  table: accCharts,
  pageKeys: [`${P}.chart-of-accounts`],
  publicRead: true,
  schema: chartSchema,
  updateSchema: autoSchema(accCharts, { omit: STRUCTURE }),
  search: ['code', 'name'],
  defaultSort: { key: 'code' },
  relations: {
    parent: { fk: 'parentId', table: accCharts },
    first: { fk: 'firstId', table: accCharts },
    second: { fk: 'secondId', table: accCharts },
    third: { fk: 'thirdId', table: accCharts },
    fourth: { fk: 'fourthId', table: accCharts },
    fifth: { fk: 'fifthId', table: accCharts },
    note: { fk: 'noteId', table: accNotes, fields: ['id', 'noteNo', 'name'] },
  },
  beforeCreate: async (data, ctx, tx) => {
    const { parentId, parentCode, ...rest } = data as Row & { parentId?: number | null; parentCode?: string | null };
    let parent: typeof accCharts.$inferSelect | undefined;
    if (parentId) [parent] = await tx.select().from(accCharts).where(and(eq(accCharts.orgId, ctx.orgId), eq(accCharts.id, parentId)));
    else if (parentCode) [parent] = await tx.select().from(accCharts).where(and(eq(accCharts.orgId, ctx.orgId), eq(accCharts.code, parentCode)));
    if ((parentId || parentCode) && !parent) throw fieldError('parentCode', 'Parent account not found');
    if (parent && parent.level >= MAX_ACCOUNT_LEVEL) throw rule('INVALID_STATE', 'Accounts can be at most five levels deep');
    if (parent?.isTransaction) {
      const [used] = await tx.select({ id: voucherLines.id }).from(voucherLines).where(eq(voucherLines.accountId, parent.id)).limit(1);
      if (used) throw rule('INVALID_STATE', 'The parent account already has transactions and cannot get child accounts');
      await tx.update(accCharts).set({ isTransaction: false }).where(eq(accCharts.id, parent.id));
    }
    const path: Row = parent ? Object.fromEntries(PATH_KEYS.map((k) => [k, parent[k]])) : {};
    return {
      ...rest, parentCode: undefined, parentId: parent?.id ?? null, level: parent ? parent.level + 1 : 1, ...path,
      category: rest.category ?? parent?.category ?? null, nature: rest.nature ?? parent?.nature ?? null,
    };
  },
  afterWrite: async (row, _ctx, tx, op) => {
    if (op === 'create') await tx.update(accCharts).set({ [PATH_KEYS[(row.level as number) - 1] as string]: row.id }).where(eq(accCharts.id, row.id as number));
  },
});

export const accChartsRouter = Router();
accChartsRouter.get('/tree', async (req, res) => {
  const ctx = ctxOf(req);
  const rows = await db
    .select({ id: accCharts.id, code: accCharts.code, name: accCharts.name, level: accCharts.level, parentId: accCharts.parentId, isTransaction: accCharts.isTransaction, category: accCharts.category })
    .from(accCharts)
    .where(eq(accCharts.orgId, ctx.orgId))
    .orderBy(asc(accCharts.code));
  type Node = (typeof rows)[number] & { children: Node[] };
  const nodes = new Map<number, Node>(rows.map((r) => [r.id, { ...r, children: [] }]));
  const all = [...nodes.values()];
  const parentOf = (n: Node): Node | undefined => (n.parentId ? nodes.get(n.parentId) : undefined);
  all.forEach((n) => parentOf(n)?.children.push(n));
  const roots = all.filter((n) => !parentOf(n));
  res.json({ data: roots });
});
// Autocomplete: transaction accounts, optionally only those mapped to an office, or only bank accounts.
accChartsRouter.get('/search', async (req, res) => {
  const ctx = ctxOf(req);
  const q = z
    .object({ q: z.string().trim().default(''), transactionOnly: z.string().default('true'), officeId: zId.optional(), bankOnly: z.string().optional(), level: z.coerce.number().int().optional() })
    .parse(req.query);
  const pattern = likePattern(q.q);
  const where: (SQL | undefined)[] = [
    eq(accCharts.orgId, ctx.orgId),
    eq(accCharts.isActive, true),
    q.transactionOnly === 'true' ? eq(accCharts.isTransaction, true) : undefined,
    q.bankOnly === 'true' ? eq(accCharts.isBank, true) : undefined,
    q.level ? eq(accCharts.level, q.level) : undefined,
    q.q ? or(ilike(accCharts.code, pattern), ilike(accCharts.name, pattern)) : undefined,
    q.officeId ? sql`${accCharts.id} in (select account_id from office_account_map where office_id = ${q.officeId})` : undefined,
  ];
  const rows = await db
    .select({ id: accCharts.id, code: accCharts.code, name: accCharts.name, level: accCharts.level, isBank: accCharts.isBank, isCash: accCharts.isCash })
    .from(accCharts)
    .where(and(...where))
    .orderBy(asc(accCharts.code))
    .limit(q.bankOnly === 'true' ? BANK_SEARCH_LIMIT : SEARCH_LIMIT);
  res.json({ data: rows });
});
accChartsRouter.use(chartsCrud.router());

export const accNotesCrud = buildCrud({ table: accNotes, pageKeys: [`${P}.note-entries`], publicRead: true, schema: autoSchema(accNotes), search: ['noteNo', 'name'], defaultSort: { key: 'noteNo' } });
export const budgetParticularsCrud = buildCrud({ table: budgetParticulars, pageKeys: [`${P}.budget-particular`], publicRead: true, schema: autoSchema(budgetParticulars), search: ['name'] });
export const budgetsCrud = buildCrud({
  table: budgets,
  pageKeys: [`${P}.budget`],
  scope: 'office',
  schema: autoSchema(budgets).extend({ budgetType: z.enum(['financial', 'program']).default('financial') }),
  defaultSort: { key: 'budgetYear', order: 'desc' },
  relations: { account: { fk: 'accountId', table: accCharts }, office: { fk: 'officeId', table: offices } },
});
export const targetAchievementsCrud = buildCrud({
  table: targetAchievements,
  pageKeys: [`${P}.target-achievement`],
  scope: 'office',
  schema: autoSchema(targetAchievements),
  relations: { particular: { fk: 'particularId', table: budgetParticulars, fields: ['id', 'name'] }, product: { fk: 'productId', table: products } },
});

// ---- Vouchers ---------------------------------------------------------------------------------------------
const TYPE: Record<string, 'CA' | 'BA' | 'JV'> = { cash: 'CA', bank: 'BA', journal: 'JV', CA: 'CA', BA: 'BA', JV: 'JV' };
const lineSchema = z
  .object({
    accountId: zId,
    side: z.enum(['debit', 'credit', 'Debit', 'Credit']).optional(),
    amount: zMoney.optional(),
    debit: zMoney.optional(),
    credit: zMoney.optional(),
    narration: zOptText.optional(),
  })
  .transform((l): VoucherLineInput => {
    if (l.side && l.amount !== undefined) return l.side.toLowerCase() === 'debit' ? { accountId: l.accountId, debit: l.amount, narration: l.narration } : { accountId: l.accountId, credit: l.amount, narration: l.narration };
    return { accountId: l.accountId, debit: l.debit ?? '0', credit: l.credit ?? '0', narration: l.narration };
  });
const voucherSchema = z.object({
  transactionType: z.string().refine((v) => !!TYPE[v], 'Invalid transaction type'),
  bankAccountId: zOptId.optional(),
  description: zText,
  reference: zOptText.optional(),
  reconPurposeCode: zOptText.optional(),
  lines: z.array(lineSchema).min(1, 'Add at least one line'),
});

const TRANSACTION_TYPES: Readonly<Record<string, string>> = { CA: 'cash', BA: 'bank' };
const transactionTypeOf = (voucherType: string): string => TRANSACTION_TYPES[voucherType] ?? 'journal';

async function loadVoucher(ctx: Ctx, id: number, tx: DbOrTx = db) {
  const [v] = await tx.select().from(vouchers).where(and(eq(vouchers.id, id), eq(vouchers.orgId, ctx.orgId), inArray(vouchers.officeId, ctx.officeIds)));
  if (!v) throw notFound('Voucher');
  return v;
}
async function presentVoucher(v: typeof vouchers.$inferSelect, tx: DbOrTx = db) {
  const lines = await tx.select().from(voucherLines).where(eq(voucherLines.voucherId, v.id)).orderBy(asc(voucherLines.lineNo));
  return {
    ...v,
    transactionType: transactionTypeOf(v.voucherType),
    lines: (await attach(lines as Row[], { account: { fk: 'accountId', table: accCharts } }, tx)).map((l) => ({ ...l, side: D(l.debit as string).isZero() ? 'credit' : 'debit', amount: D(l.debit as string).isZero() ? l.credit : l.debit })),
  };
}
function listWhere(ctx: Ctx, raw: Record<string, string>): SQL | undefined {
  const officeId = raw.officeId ? Number(raw.officeId) : undefined;
  if (officeId !== undefined && !ctx.officeIds.includes(officeId)) throw forbidden('That office is outside your working area');
  const pattern = raw.q ? likePattern(raw.q) : undefined;
  return and(
    eq(vouchers.orgId, ctx.orgId),
    officeId ? eq(vouchers.officeId, officeId) : inArray(vouchers.officeId, ctx.officeIds),
    raw.dateFrom ? gte(vouchers.trxDate, raw.dateFrom) : undefined,
    raw.dateTo ? lte(vouchers.trxDate, raw.dateTo) : undefined,
    raw.trxDate ? eq(vouchers.trxDate, raw.trxDate) : undefined,
    raw.voucherType ? eq(vouchers.voucherType, raw.voucherType) : undefined,
    raw.isAuto ? eq(vouchers.isAuto, raw.isAuto === 'true') : undefined,
    raw.reconcileStatus ? eq(vouchers.reconcileStatus, raw.reconcileStatus) : undefined,
    raw.purpose ? eq(vouchers.reconPurposeCode, raw.purpose) : undefined,
    pattern ? or(ilike(vouchers.voucherNo, pattern), ilike(vouchers.description, pattern), ilike(vouchers.reference, pattern)) : undefined,
  );
}

export const vouchersRouter = Router();
const canVoucher = requireAccess([`${P}.voucher-entries`], [`${P}.reconcile-entries`, 'accounts.account-reports']);
const canReconcile = requirePage(`${P}.reconcile-entries`);

async function listVouchers(ctx: Ctx, raw: Record<string, string>, lq: ReturnType<typeof parseListQuery>, extra?: SQL) {
  const where = and(listWhere(ctx, raw), extra);
  const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)::int` }).from(vouchers).where(where);
  let query = db.select().from(vouchers).where(where).orderBy(desc(vouchers.trxDate), desc(vouchers.seq)).$dynamic();
  if (!lq.all) query = query.limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  const rows = await query;
  const data = (await attach(rows as Row[], { office: { fk: 'officeId', table: offices }, reconcileOffice: { fk: 'reconcileOfficeId', table: offices } })).map((r) => ({
    ...r, debit: r.totalDebit, credit: r.totalCredit, transactionType: transactionTypeOf(r.voucherType as string),
    receivedAt: r.reconcileStatus === 'received' ? r.updatedAt : null,
  }));
  return { data, meta: { page: lq.all ? 1 : lq.page, pageSize: lq.all ? rows.length : lq.pageSize, total } };
}

// Default list = vouchers of the open business day (as the reference shows), unless a date filter is given.
vouchersRouter.get('/', canVoucher, async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  res.json(await listVouchers(ctx, lq.raw, lq));
});

// Reconcile entries: inter-office vouchers that are sent to / received by another office.
vouchersRouter.get('/reconcile', canReconcile, async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const zone = lq.raw.zoneId ? sql`${vouchers.officeId} in (select id from offices where second_level_id = ${Number(lq.raw.zoneId)} or id = ${Number(lq.raw.zoneId)})` : undefined;
  res.json(await listVouchers(ctx, lq.raw, lq, and(sql`${vouchers.reconPurposeCode} is not null`, zone)));
});
vouchersRouter.post('/reconcile/send', canReconcile, async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ voucherIds: z.array(zId).min(1), toOfficeId: zOptId.optional() }).parse(req.body);
  const updated = await db
    .update(vouchers)
    .set({ reconcileStatus: 'sent', reconcileOfficeId: body.toOfficeId ?? null, updatedBy: ctx.userId, updatedAt: new Date() })
    .where(and(eq(vouchers.orgId, ctx.orgId), inArray(vouchers.officeId, ctx.officeIds), inArray(vouchers.id, body.voucherIds), eq(vouchers.reconcileStatus, 'none')))
    .returning({ id: vouchers.id });
  res.json({ data: { sent: updated.length } });
});
vouchersRouter.post('/:id/receive', canReconcile, async (req, res) => {
  const ctx = ctxOf(req);
  const [v] = await db.select().from(vouchers).where(and(eq(vouchers.id, Number(req.params.id) || 0), eq(vouchers.orgId, ctx.orgId)));
  if (!v) throw notFound('Voucher');
  if (v.reconcileStatus !== 'sent') throw rule('INVALID_STATE', 'Only a sent voucher can be received');
  if (v.reconcileOfficeId && !ctx.officeIds.includes(v.reconcileOfficeId)) throw forbidden('This voucher was sent to another office');
  const [updated] = await db.update(vouchers).set({ reconcileStatus: 'received', updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(vouchers.id, v.id)).returning();
  res.json({ data: updated });
});

vouchersRouter.get('/:id', canVoucher, async (req, res) => {
  res.json({ data: await presentVoucher(await loadVoucher(ctxOf(req), Number(req.params.id) || 0)) });
});
vouchersRouter.post('/', canVoucher, async (req, res) => {
  const ctx = ctxOf(req);
  const body = voucherSchema.parse(req.body);
  const out = await db.transaction(async (tx) => {
    const day = await requireOpenDay(tx, ctx.officeId);
    const v = await createVoucher(tx, {
      orgId: ctx.orgId, officeId: ctx.officeId, trxDate: day.businessDate, voucherType: TYPE[body.transactionType] as 'CA', description: body.description,
      reference: body.reference, bankAccountId: body.bankAccountId, reconPurposeCode: body.reconPurposeCode, lines: body.lines, userId: ctx.userId,
    });
    await markDayDirty(tx, day.id, 'vouchers');
    return presentVoucher(v, tx);
  });
  res.status(HTTP_CREATED).json({ data: out });
});

/** Manual vouchers of the open day can be changed; auto vouchers and earlier days cannot. */
async function editable(ctx: Ctx, id: number, tx: DbOrTx) {
  const v = await loadVoucher(ctx, id, tx);
  if (v.isAuto) throw rule('INVALID_STATE', 'Auto vouchers are created by the process and cannot be changed by hand');
  const day = await requireOpenDay(tx, v.officeId);
  if (v.trxDate !== day.businessDate) throw rule('PERIOD_CLOSED', 'Only vouchers of the current business day can be changed');
  return { v, day };
}
vouchersRouter.put('/:id', canVoucher, async (req, res) => {
  const ctx = ctxOf(req);
  const body = voucherSchema.parse(req.body);
  const out = await db.transaction(async (tx) => {
    const { v, day } = await editable(ctx, Number(req.params.id) || 0, tx);
    const updated = await replaceVoucher(tx, v.id, {
      orgId: ctx.orgId, officeId: v.officeId, trxDate: v.trxDate, voucherType: TYPE[body.transactionType] as 'CA', description: body.description,
      reference: body.reference, bankAccountId: body.bankAccountId, reconPurposeCode: body.reconPurposeCode, lines: body.lines, userId: ctx.userId,
    });
    await markDayDirty(tx, day.id, 'vouchers');
    return presentVoucher(updated, tx);
  });
  res.json({ data: out });
});
vouchersRouter.delete('/:id', canVoucher, async (req, res) => {
  const ctx = ctxOf(req);
  await db.transaction(async (tx) => {
    const { v, day } = await editable(ctx, Number(req.params.id) || 0, tx);
    await tx.delete(vouchers).where(eq(vouchers.id, v.id));
    await markDayDirty(tx, day.id, 'vouchers');
  });
  res.status(HTTP_NO_CONTENT).end();
});

// ---- Accounting Correction: change the account / amounts of a voucher line --------------------------------
export const accountCodeCorrectionsRouter = Router();
const canCorrect = requirePage('transactions.corrections-and-others.accounting-correction', 'transactions.corrections-and-others.accounting-correction-code-add');
accountCodeCorrectionsRouter.get('/', canCorrect, async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const pattern = lq.q ? `%${lq.q}%` : undefined;
  const where = and(
    eq(vouchers.orgId, ctx.orgId),
    inArray(vouchers.officeId, ctx.officeIds),
    lq.raw.date ? eq(vouchers.trxDate, lq.raw.date) : undefined,
    pattern ? or(ilike(vouchers.voucherNo, pattern), ilike(accCharts.code, pattern)) : undefined,
  );
  const base = db.select({ total: sql<number>`count(*)::int` }).from(voucherLines).innerJoin(vouchers, eq(vouchers.id, voucherLines.voucherId)).innerJoin(accCharts, eq(accCharts.id, voucherLines.accountId)).where(where);
  const [{ total } = { total: 0 }] = await base;
  const rows = await db
    .select({
      id: voucherLines.id, voucherId: vouchers.id, transactionDate: vouchers.trxDate, voucherNo: vouchers.voucherNo, voucherType: vouchers.voucherType,
      accountId: accCharts.id, accountCode: accCharts.code, accountName: accCharts.name, narration: voucherLines.narration,
      reconPurpose: vouchers.reconPurposeCode, credit: voucherLines.credit, debit: voucherLines.debit,
    })
    .from(voucherLines)
    .innerJoin(vouchers, eq(vouchers.id, voucherLines.voucherId))
    .innerJoin(accCharts, eq(accCharts.id, voucherLines.accountId))
    .where(where)
    .orderBy(desc(vouchers.trxDate), desc(vouchers.seq), asc(voucherLines.lineNo))
    .limit(lq.pageSize)
    .offset((lq.page - 1) * lq.pageSize);
  res.json({ data: rows, meta: { page: lq.page, pageSize: lq.pageSize, total } });
});
accountCodeCorrectionsRouter.put('/:lineId', canCorrect, async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ accountId: zId, debit: zMoney.optional(), credit: zMoney.optional(), narration: zOptText.optional() }).parse(req.body);
  const out = await db.transaction(async (tx) => {
    const [line] = await tx.select().from(voucherLines).where(eq(voucherLines.id, Number(req.params.lineId) || 0));
    if (!line) throw notFound('Voucher line');
    const v = await loadVoucher(ctx, line.voucherId, tx);
    const [oldAcc] = await tx.select().from(accCharts).where(eq(accCharts.id, line.accountId));
    const [newAcc] = await tx.select().from(accCharts).where(and(eq(accCharts.id, body.accountId), eq(accCharts.orgId, ctx.orgId)));
    if (!newAcc?.isTransaction) throw fieldError('accountId', 'Choose a transaction account');
    const debit = body.debit ?? line.debit;
    const credit = body.credit ?? line.credit;
    const [updated] = await tx.update(voucherLines).set({ accountId: newAcc.id, debit, credit, narration: body.narration ?? line.narration }).where(eq(voucherLines.id, line.id)).returning();
    const [totals] = await tx.select({ d: sql<string>`coalesce(sum(debit),0)`, c: sql<string>`coalesce(sum(credit),0)` }).from(voucherLines).where(eq(voucherLines.voucherId, v.id));
    if (!D(totals?.d).eq(D(totals?.c))) throw rule('VOUCHER_NOT_BALANCED', 'After this change the voucher would not balance. Correct the opposite line in the same request first.');
    await tx.update(vouchers).set({ totalDebit: m(totals?.d), totalCredit: m(totals?.c), isPosted: false, postedAt: null, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(vouchers.id, v.id));
    await tx.insert(correctionLogs).values({
      orgId: ctx.orgId, officeId: v.officeId, userId: ctx.userId, kind: 'accounts', businessDate: v.trxDate, refTable: 'voucher_lines', refId: line.id,
      before: { voucherNo: v.voucherNo, date: v.trxDate, accountCode: oldAcc?.code, accountName: oldAcc?.name, debit: line.debit, credit: line.credit },
      after: { voucherNo: v.voucherNo, date: v.trxDate, accountCode: newAcc.code, accountName: newAcc.name, debit, credit },
    });
    // the ledger of that date must be posted again
    await tx.execute(sql`update business_days set ledger_posted_at = null where office_id = ${v.officeId} and business_date = ${v.trxDate} and status = 'open'`);
    await repostClosedDate(tx, v.officeId, v.trxDate);
    return updated;
  });
  res.json({ data: out });
});

/** Rebuilds the ledger balances of one office and date from its vouchers (used by corrections on closed days). */
export async function repostClosedDate(tx: DbOrTx, officeId: number, date: string): Promise<void> {
  await tx.execute(sql`delete from acc_ledger_balances where office_id = ${officeId} and business_date = ${date}`);
  await tx.execute(sql`
    insert into acc_ledger_balances (office_id, account_id, business_date, debit, credit)
    select v.office_id, l.account_id, v.trx_date, sum(l.debit), sum(l.credit)
    from voucher_lines l join vouchers v on v.id = l.voucher_id
    where v.office_id = ${officeId} and v.trx_date = ${date}
    group by v.office_id, l.account_id, v.trx_date`);
  await tx.execute(sql`update vouchers set is_posted = true, posted_at = now() where office_id = ${officeId} and trx_date = ${date}`);
}

// ---- Batch posting ----------------------------------------------------------------------------------------
export const batchPostingsRouter = Router();
batchPostingsRouter.use(requirePage(`${P}.batchposting`));
const batchRow = z.object({
  id: zOptId.optional(), batchFileDate: zDate, batchFileNo: zText, trDate: zDate, officeId: zId, unitName: zOptText.optional(), accountId: zId,
  voucherType: zOptText.optional(), narration: zOptText.optional(), credit: zMoney.default('0.00'), debit: zMoney.default('0.00'),
});
batchPostingsRouter.get('/files', async (req, res) => {
  const ctx = ctxOf(req);
  const rows = await db.selectDistinct({ batchFileDate: batchPostings.batchFileDate, batchFileNo: batchPostings.batchFileNo }).from(batchPostings).where(eq(batchPostings.orgId, ctx.orgId)).orderBy(desc(batchPostings.batchFileDate));
  res.json({ data: rows });
});
batchPostingsRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const where = and(
    eq(batchPostings.orgId, ctx.orgId), inArray(batchPostings.officeId, ctx.officeIds),
    lq.raw.batchFileDate ? eq(batchPostings.batchFileDate, lq.raw.batchFileDate) : undefined,
    lq.raw.batchFileNo ? eq(batchPostings.batchFileNo, lq.raw.batchFileNo) : undefined,
  );
  const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)::int` }).from(batchPostings).where(where);
  const size = lq.raw.pageSize ? lq.pageSize : BATCH_PAGE_SIZE;
  const rows = await db.select().from(batchPostings).where(where).orderBy(asc(batchPostings.id)).limit(size).offset((lq.page - 1) * size);
  res.json({ data: await attach(rows as Row[], { office: { fk: 'officeId', table: offices }, account: { fk: 'accountId', table: accCharts } }), meta: { page: lq.page, pageSize: size, total } });
});
batchPostingsRouter.put('/', async (req, res) => {
  const ctx = ctxOf(req);
  const { rows } = z.object({ rows: z.array(batchRow).min(1).max(MAX_BATCH_ROWS) }).parse(req.body);
  const saved = await db.transaction(async (tx) => {
    return mapSeries(rows, async (r) => {
      if (!ctx.officeIds.includes(r.officeId)) throw forbidden('That office is outside your working area');
      const { id, ...values } = r;
      if (!id) {
        const [created] = await tx.insert(batchPostings).values({ ...values, orgId: ctx.orgId, createdBy: ctx.userId }).returning();
        return created;
      }
      const [updated] = await tx.update(batchPostings).set({ ...values, updatedBy: ctx.userId, updatedAt: new Date() }).where(and(eq(batchPostings.id, id), eq(batchPostings.orgId, ctx.orgId), eq(batchPostings.isPosted, false))).returning();
      if (!updated) throw notFound('Batch row');
      return updated;
    });
  });
  res.json({ data: saved });
});
batchPostingsRouter.delete('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  await db.delete(batchPostings).where(and(eq(batchPostings.id, Number(req.params.id) || 0), eq(batchPostings.orgId, ctx.orgId), eq(batchPostings.isPosted, false)));
  res.status(HTTP_NO_CONTENT).end();
});

export { officeAccountMap };
