import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db, type DbOrTx } from '../../db/client.js';
import {
  accCharts, centers, cumAis, cumMis, employees, investors, members, mraMfiInfos, mraRemittanceActivities, mraTrainingSummaries, mraWelfareActivities,
  offices, products, savingsAccounts, savingsNominees, savingsTransactions,
} from '../../db/schema/index.js';
import { markDayDirty, requireOpenDay } from '../../lib/businessDay.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { addMonths } from '../../lib/dates.js';
import { buildCrud } from '../../lib/crud.js';
import { fieldError, rule } from '../../lib/errors.js';
import { D } from '../../lib/money.js';
import { HTTP_CREATED } from '../../lib/http.js';
import { likePattern } from '../../lib/sql.js';
import { autoSchema, zDecimal, zId, zMoney, zOptDate, zOptId, zOptText, zText } from '../../lib/zod.js';
import { requirePage } from '../../middleware/auth.js';
import { applySavings, reverseSavings } from './savings.service.js';

type Row = Record<string, unknown>;
const PAGE = 'opening-entries.savings-account-opening';
const UPDATE_PAGE = 'opening-entries.savings-installment-update';
const RATE_DECIMALS = 4;
const MAX_NOMINEES = 10;
const FULL_ALLOCATION = 100;
const PERCENT_DECIMALS = 2;

const nomineeSchema = z.object({ name: zText, fatherName: zOptText.optional(), relation: zOptText.optional(), address: zOptText.optional(), allocation: zDecimal(RATE_DECIMALS).default('100.0000') });
const accountSchema = z.object({
  officeId: zOptId.optional(),
  centerId: zOptId.optional(),
  memberId: zId,
  productId: zId,
  savingsInstallment: zMoney.optional(),
  refEmployeeId: zOptId.optional(),
  maturedDate: zOptDate.optional(),
  nominees: z.array(nomineeSchema).max(MAX_NOMINEES).default([]),
});

async function saveNominees(tx: DbOrTx, accountId: number, nominees: z.infer<typeof nomineeSchema>[], ctx: Ctx): Promise<void> {
  if (nominees.length) {
    const total = nominees.reduce((a, n) => a.plus(n.allocation), D(0));
    if (!total.eq(FULL_ALLOCATION)) throw rule('NOMINEE_ALLOCATION', `Nominee allocation must total 100% (now ${total.toFixed(PERCENT_DECIMALS)}%)`);
  }
  await tx.delete(savingsNominees).where(eq(savingsNominees.savingsAccountId, accountId));
  if (nominees.length) await tx.insert(savingsNominees).values(nominees.map((n) => ({ ...n, savingsAccountId: accountId, createdBy: ctx.userId })));
}

async function nextAccountNo(tx: DbOrTx, memberId: number, productId: number): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(${savingsAccounts.accountNo}), 0)::int` })
    .from(savingsAccounts)
    .where(and(eq(savingsAccounts.memberId, memberId), eq(savingsAccounts.productId, productId)));
  return (row?.n ?? 0) + 1;
}

export const savingsAccountsCrud = buildCrud({
  table: savingsAccounts,
  pageKeys: [PAGE, UPDATE_PAGE],
  readOnlyPageKeys: ['transactions.collections', 'transactions.corrections-and-others', 'reports.ledger'],
  scope: 'office',
  schema: accountSchema,
  defaultSort: { key: 'id', order: 'desc' },
  relations: {
    office: { fk: 'officeId', table: offices },
    center: { fk: 'centerId', table: centers },
    member: { fk: 'memberId', table: members },
    product: { fk: 'productId', table: products },
    refEmployee: { fk: 'refEmployeeId', table: employees },
  },
  filters: (q, ctx) => {
    const pattern = q.q ? likePattern(q.q) : undefined;
    return [pattern ? sql`${savingsAccounts.memberId} in (select id from members where org_id = ${ctx.orgId} and (code ilike ${pattern} or name ilike ${pattern}))` : undefined];
  },
  present: async (rows) => {
    const ids = rows.map((r) => r.id as number);
    const nominees = ids.length ? await db.select().from(savingsNominees).where(inArray(savingsNominees.savingsAccountId, ids)) : [];
    return rows.map((r) => ({
      ...r,
      isActive: r.status === 'active',
      // names used by the "Savings Installment Update" grid
      deposit: r.depositTotal, withdrawal: r.withdrawalTotal, cumInterest: r.interestTotal, penalty: r.penaltyTotal, trDate: r.lastTrxDate,
      nominees: nominees.filter((n) => n.savingsAccountId === r.id),
    }));
  },
  beforeCreate: async (data, ctx, tx) => {
    const [member] = await tx.select().from(members).where(and(eq(members.id, data.memberId), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds)));
    if (!member) throw fieldError('memberId', 'Member not found');
    if (member.status !== 'active') throw rule('INVALID_STATE', 'Only an approved, active member can open a savings account');
    const [product] = await tx.select().from(products).where(and(eq(products.id, data.productId), eq(products.orgId, ctx.orgId)));
    if (!product || product.productType !== 'savings') throw fieldError('productId', 'Choose a savings product');
    const day = await requireOpenDay(tx, member.officeId);
    const installment = data.savingsInstallment ?? product.savingsInstallment;
    return {
      nominees: undefined, officeId: member.officeId, centerId: member.centerId, accountNo: await nextAccountNo(tx, member.id, product.id),
      openingDate: day.businessDate, interestRate: product.scRate, savingsInstallment: installment,
      maturedDate: data.maturedDate ?? (product.duration > 0 ? addMonths(day.businessDate, product.duration) : null), status: 'active',
    };
  },
  beforeUpdate: (data, existing) => {
    if (existing.status === 'closed') throw rule('INVALID_STATE', 'A closed account cannot be changed');
    // Owner, product and office of an account never change through an edit.
    return { ...data, memberId: undefined, productId: undefined, officeId: undefined, centerId: undefined, nominees: undefined };
  },
  beforeDelete: async (existing, _ctx, tx) => {
    const [used] = await tx.select({ id: savingsTransactions.id }).from(savingsTransactions).where(eq(savingsTransactions.savingsAccountId, existing.id as number)).limit(1);
    if (used) throw rule('INVALID_STATE', 'This account has transactions; close it instead of deleting');
  },
});

export const savingsAccountsRouter = Router();
const canOpen = requirePage(PAGE);

savingsAccountsRouter.get('/next-no', canOpen, async (req, res) => {
  const q = z.object({ memberId: zId, productId: zId }).parse(req.query);
  const ctx = ctxOf(req);
  const [product] = await db.select().from(products).where(and(eq(products.id, q.productId), eq(products.orgId, ctx.orgId)));
  res.json({ data: { accountNo: await nextAccountNo(db, q.memberId, q.productId), interestRate: product?.scRate ?? null, savingsInstallment: product?.savingsInstallment ?? null } });
});
// The list's "PostToLedger" button: nothing to post for accounts themselves; kept so the button has a result.
savingsAccountsRouter.post('/post-to-ledger', canOpen, async (_req, res) => {
  res.json({ data: { status: 'success', message: 'Savings accounts are up to date. Balances are posted by the day process.' } });
});

// Create / update with nominees in the same transaction.
savingsAccountsRouter.post('/', canOpen, async (req, res) => {
  const ctx = ctxOf(req);
  const body = accountSchema.parse(req.body);
  const created = await savingsAccountsCrud.create(ctx, body);
  await db.transaction((tx) => saveNominees(tx, created.id as number, body.nominees, ctx));
  res.status(HTTP_CREATED).json({ data: await savingsAccountsCrud.get(ctx, created.id as number) });
});
savingsAccountsRouter.put('/:id', canOpen, async (req, res) => {
  const ctx = ctxOf(req);
  const body = accountSchema.partial().extend({ nominees: z.array(nomineeSchema).max(MAX_NOMINEES).optional() }).parse(req.body);
  const id = Number(req.params.id) || 0;
  const existing = await savingsAccountsCrud.findRaw(ctx, id);
  if (existing.status === 'closed') throw rule('INVALID_STATE', 'A closed account cannot be changed');
  await db.transaction(async (tx) => {
    await tx
      .update(savingsAccounts)
      .set({
        ...(body.savingsInstallment !== undefined ? { savingsInstallment: body.savingsInstallment } : {}),
        ...(body.refEmployeeId !== undefined ? { refEmployeeId: body.refEmployeeId } : {}),
        ...(body.maturedDate !== undefined ? { maturedDate: body.maturedDate } : {}),
        updatedBy: ctx.userId, updatedAt: new Date(),
      })
      .where(eq(savingsAccounts.id, id));
    if (body.nominees) await saveNominees(tx, id, body.nominees, ctx);
  });
  res.json({ data: await savingsAccountsCrud.get(ctx, id) });
});

/**
 * Savings Installment Update: change the instalment / rate / maturity, and (while the account has no other
 * transactions) set its opening balances for data migration.
 */
const patchSchema = z.object({
  savingsInstallment: zMoney.optional(), interestRate: zDecimal(RATE_DECIMALS).optional(), maturedDate: zOptDate.optional(),
  deposit: zMoney.optional(), withdrawal: zMoney.optional(), cumInterest: zMoney.optional(), monthlyInterest: zMoney.optional(), penalty: zMoney.optional(),
});
savingsAccountsRouter.patch('/:id', requirePage(UPDATE_PAGE), async (req, res) => {
  const ctx = ctxOf(req);
  const body = patchSchema.parse(req.body);
  const id = Number(req.params.id) || 0;
  const existing = await savingsAccountsCrud.findRaw(ctx, id);
  await db.transaction(async (tx) => {
    const setsOpening = [body.deposit, body.withdrawal, body.cumInterest, body.penalty].some((v) => v !== undefined);
    if (setsOpening) {
      const [other] = await tx.select({ id: savingsTransactions.id }).from(savingsTransactions).where(and(eq(savingsTransactions.savingsAccountId, id), ne(savingsTransactions.kind, 'opening'))).limit(1);
      if (other) throw rule('INVALID_STATE', 'Opening balances can only be set before the account has transactions');
      const day = await requireOpenDay(tx, existing.officeId as number);
      const [opening] = await tx.select().from(savingsTransactions).where(and(eq(savingsTransactions.savingsAccountId, id), eq(savingsTransactions.kind, 'opening')));
      if (opening) await reverseSavings(tx, opening);
      const values = { deposit: body.deposit ?? '0', withdrawal: body.withdrawal ?? '0', interest: body.cumInterest ?? '0', penalty: body.penalty ?? '0' };
      if (Object.values(values).some((v) => !D(v).isZero())) {
        await applySavings(tx, id, { ...values, kind: 'opening', source: 'opening', businessDate: day.businessDate, userId: ctx.userId, allowInactive: true });
      }
    }
    await tx
      .update(savingsAccounts)
      .set({
        ...(body.savingsInstallment !== undefined ? { savingsInstallment: body.savingsInstallment } : {}),
        ...(body.interestRate !== undefined ? { interestRate: body.interestRate } : {}),
        ...(body.maturedDate !== undefined ? { maturedDate: body.maturedDate } : {}),
        ...(body.monthlyInterest !== undefined ? { monthlyInterest: body.monthlyInterest } : {}),
        updatedBy: ctx.userId, updatedAt: new Date(),
      })
      .where(eq(savingsAccounts.id, id));
  });
  res.json({ data: await savingsAccountsCrud.get(ctx, id) });
});
// list, get and delete come from the generic resource
savingsAccountsRouter.use(savingsAccountsCrud.router());

// ---- Opening balances and regulator data ------------------------------------------------------------------
export const cumMisCrud = buildCrud({
  table: cumMis,
  pageKeys: ['opening-entries.cum-mis'],
  scope: 'office',
  schema: autoSchema(cumMis),
  dateColumn: 'misDate',
  defaultSort: { key: 'misDate', order: 'desc' },
  relations: { office: { fk: 'officeId', table: offices }, center: { fk: 'centerId', table: centers }, product: { fk: 'productId', table: products }, investor: { fk: 'investorId', table: investors } },
});
export const cumAisCrud = buildCrud({
  table: cumAis,
  pageKeys: ['opening-entries.cum-ais'],
  scope: 'office',
  schema: autoSchema(cumAis).extend({ voucherType: z.enum(['debit', 'credit', 'Debit', 'Credit']).transform((v) => v.toLowerCase()) }),
  dateColumn: 'aisDate',
  defaultSort: { key: 'aisDate', order: 'desc' },
  relations: { office: { fk: 'officeId', table: offices }, account: { fk: 'accountId', table: accCharts } },
  beforeCreate: (data) => (data.voucherType === 'debit' ? { credit: '0.00' } : { debit: '0.00' }),
  beforeUpdate: (data) => (data.voucherType === 'debit' ? { credit: '0.00' } : { debit: '0.00' }),
});
const MRA = 'opening-entries.mra-entry';
export const welfareCrud = buildCrud({ table: mraWelfareActivities, pageKeys: [`${MRA}.welfare-activities`, MRA], scope: 'office', schema: autoSchema(mraWelfareActivities), dateColumn: 'activityDate', defaultSort: { key: 'activityDate', order: 'desc' } });
export const remittanceCrud = buildCrud({ table: mraRemittanceActivities, pageKeys: [`${MRA}.remittance-activities`, MRA], scope: 'office', schema: autoSchema(mraRemittanceActivities), dateColumn: 'transactionDate', defaultSort: { key: 'transactionDate', order: 'desc' } });
export const trainingCrud = buildCrud({ table: mraTrainingSummaries, pageKeys: [`${MRA}.training-summary`, MRA], scope: 'office', schema: autoSchema(mraTrainingSummaries), dateColumn: 'trainingDate', defaultSort: { key: 'trainingDate', order: 'desc' } });
export const mfiInfoCrud = buildCrud({ table: mraMfiInfos, pageKeys: [`${MRA}.mfi-info`, MRA], schema: autoSchema(mraMfiInfos), search: ['mfiName', 'licenseNo'] });

export { markDayDirty };
