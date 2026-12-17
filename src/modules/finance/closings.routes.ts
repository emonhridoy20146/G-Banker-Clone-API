import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db, type DbOrTx } from '../../db/client.js';
import {
  accountCloses, centers, expireInfos, loanTransactions, loans, members, offices, products, savingsAccounts, writeOffs,
} from '../../db/schema/index.js';
import { markDayDirty, openDay, requireOpenDay } from '../../lib/businessDay.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { attach, buildCrud, parseListQuery, type Relation } from '../../lib/crud.js';
import { today } from '../../lib/dates.js';
import { fieldError, notFound, rule } from '../../lib/errors.js';
import { D, m } from '../../lib/money.js';
import { autoSchema, zId, zMoney, zOptDate, zOptId, zOptText } from '../../lib/zod.js';
import { requirePage } from '../../middleware/auth.js';
import { principalBalance, scBalance } from './loan.service.js';
import { applySavings, type SavingsAccount } from './savings.service.js';
import { auditAs, HTTP_CREATED, HTTP_NO_CONTENT, loanInScope, rowsOf, savingsInScope, type Row } from './shared.js';

const T = 'transactions.corrections-and-others';
const PARTY: Record<string, Relation> = {
  office: { fk: 'officeId', table: offices },
  center: { fk: 'centerId', table: centers },
  member: { fk: 'memberId', table: members },
};
const page = (rows: Row[], lq: { page: number; pageSize: number }, total: number) => ({ data: rows, meta: { page: lq.page, pageSize: lq.pageSize, total } });

// ---- Write-off declaration --------------------------------------------------------------------------------------
export const writeOffsRouter = Router();
writeOffsRouter.use(requirePage(`${T}.writeoff-declaration`, `${T}.writeoff-declaration-new`));
const WRITE_OFF_RELATIONS: Record<string, Relation> = { ...PARTY, loan: { fk: 'loanId', table: loans, fields: ['id', 'loanNo', 'productId', 'principalAmount', 'disburseDate', 'expiryDate'], nameField: 'loanNo' } };

/** Loans past their last instalment date that still have a balance: the candidates of the declaration screen. */
async function eligibleLoans(ctx: Ctx, asOf: string): Promise<Row[]> {
  const rows = await db
    .select()
    .from(loans)
    .where(and(eq(loans.orgId, ctx.orgId), inArray(loans.officeId, ctx.officeIds), eq(loans.status, 'disbursed'), lt(loans.expiryDate, asOf), sql`${loans.id} not in (select loan_id from write_offs)`))
    .orderBy(loans.expiryDate);
  const withParty = await attach(rows as Row[], { ...PARTY, product: { fk: 'productId', table: products } });
  return withParty.map((l, i) => ({ ...l, writeOffPrincipal: m(principalBalance(rows[i] as (typeof rows)[number])), writeOffInterest: m(scBalance(rows[i] as (typeof rows)[number])) }));
}

writeOffsRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  if (lq.raw.stage === 'eligible') {
    const day = await openDay(db, ctx.officeId);
    const rows = await eligibleLoans(ctx, lq.raw.asOf ?? day?.businessDate ?? today());
    res.json(page(rows, { page: 1, pageSize: rows.length }, rows.length));
    return;
  }
  const where = and(eq(writeOffs.orgId, ctx.orgId), inArray(writeOffs.officeId, ctx.officeIds), lq.raw.stage ? eq(writeOffs.stage, lq.raw.stage) : undefined);
  const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(writeOffs).where(where);
  const rows = await db.select().from(writeOffs).where(where).orderBy(desc(writeOffs.declareDate), desc(writeOffs.id)).limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  res.json(page(await attach(rows as Row[], WRITE_OFF_RELATIONS), lq, count?.total ?? 0));
});

writeOffsRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ loanId: zId, declareDate: zOptDate.optional(), writeOffPrincipal: zMoney.optional(), writeOffInterest: zMoney.optional() }).parse(req.body);
  const row = await db.transaction(async (tx) => {
    const loan = await loanInScope(ctx, body.loanId, tx);
    if (loan.status !== 'disbursed') throw rule('INVALID_STATE', `Loan ${loan.loanNo} is not an active loan`);
    const day = await requireOpenDay(tx, loan.officeId);
    const [existing] = await tx.select().from(writeOffs).where(eq(writeOffs.loanId, loan.id));
    if (existing) throw rule('INVALID_STATE', `Loan ${loan.loanNo} is already declared as write-off`);
    const principal = D(body.writeOffPrincipal ?? principalBalance(loan));
    if (principal.lte(0) || principal.gt(principalBalance(loan))) throw rule('LIMIT_EXCEEDED', `Write-off principal must be between 0 and the loan balance (${m(principalBalance(loan))})`);
    const [created] = await tx
      .insert(writeOffs)
      .values({
        orgId: ctx.orgId, officeId: loan.officeId, centerId: loan.centerId, memberId: loan.memberId, loanId: loan.id, declareDate: body.declareDate ?? day.businessDate,
        writeOffPrincipal: m(principal), writeOffInterest: m(body.writeOffInterest ?? scBalance(loan)), createdBy: ctx.userId, updatedBy: ctx.userId,
      })
      .returning();
    return created as Row;
  });
  res.status(HTTP_CREATED).json({ data: (await attach([row], WRITE_OFF_RELATIONS))[0] });
});

writeOffsRouter.delete('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  const [row] = await db.select().from(writeOffs).where(and(eq(writeOffs.id, zId.parse(req.params.id)), inArray(writeOffs.officeId, ctx.officeIds)));
  if (!row) throw notFound('Write-off');
  if (row.stage !== 'declared') throw rule('INVALID_STATE', 'A final write-off cannot be removed');
  await db.delete(writeOffs).where(eq(writeOffs.id, row.id));
  res.status(HTTP_NO_CONTENT).end();
});

writeOffsRouter.post('/:loanId/final', auditAs('write-off'), async (req, res) => {
  const ctx = ctxOf(req);
  const row = await db.transaction(async (tx) => {
    const loan = await loanInScope(ctx, zId.parse(req.params.loanId), tx);
    const [declared] = await tx.select().from(writeOffs).where(eq(writeOffs.loanId, loan.id));
    if (!declared) throw rule('INVALID_STATE', 'Declare the write-off first');
    if (declared.stage !== 'declared' || loan.status !== 'disbursed') throw rule('INVALID_STATE', 'This loan is already written off');
    const day = await requireOpenDay(tx, loan.officeId);
    const principal = D(declared.writeOffPrincipal).gt(principalBalance(loan)) ? m(principalBalance(loan)) : declared.writeOffPrincipal;
    await tx.insert(loanTransactions).values({
      orgId: loan.orgId, officeId: loan.officeId, centerId: loan.centerId, memberId: loan.memberId, loanId: loan.id, businessDate: day.businessDate, kind: 'write_off',
      principal, serviceCharge: m(0), total: principal, transType: 'transfer', source: 'process', employeeId: loan.employeeId, createdBy: ctx.userId, updatedBy: ctx.userId,
    });
    await tx.update(loans).set({ status: 'written_off', lastTrxDate: day.businessDate, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(loans.id, loan.id));
    const [updated] = await tx.update(writeOffs).set({ stage: 'final', finalDate: day.businessDate, writeOffPrincipal: principal, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(writeOffs.id, declared.id)).returning();
    await markDayDirty(tx, day.id);
    return updated as Row;
  });
  res.json({ data: (await attach([row], WRITE_OFF_RELATIONS))[0] });
});

// ---- Recovery after write-off -------------------------------------------------------------------------------------
/**
 * Money collected on a finally written-off loan. The loan balance is already zero, so a recovery carries the
 * amount in `total` only (principal and service charge stay zero) and books "Write-off loan recovery" income.
 */
const RECOVERY_KIND = 'post_write_off_recovery';
const recoverySchema = z.object({
  amount: zMoney, transType: z.enum(['cash', 'bank']).default('cash'), bankAccountId: zOptId.optional(), chequeNo: zOptText.optional(), remarks: zOptText.optional(),
});

async function writtenOffLoan(ctx: Ctx, loanId: number, tx: DbOrTx = db) {
  const loan = await loanInScope(ctx, loanId, tx);
  const [declared] = await tx.select().from(writeOffs).where(eq(writeOffs.loanId, loan.id));
  if (!declared || declared.stage !== 'final' || loan.status !== 'written_off') throw rule('INVALID_STATE', `Loan ${loan.loanNo} is not finally written off`);
  return { loan, declared };
}

const recoveredSoFar = async (tx: DbOrTx, loanId: number): Promise<string> => {
  const [row] = await tx.select({ total: sql<string>`coalesce(sum(${loanTransactions.total}), 0)` }).from(loanTransactions).where(and(eq(loanTransactions.loanId, loanId), eq(loanTransactions.kind, RECOVERY_KIND)));
  return m(row?.total ?? 0);
};

writeOffsRouter.get('/:loanId/recoveries', async (req, res) => {
  const ctx = ctxOf(req);
  const { loan, declared } = await writtenOffLoan(ctx, zId.parse(req.params.loanId));
  const rows = await db.select().from(loanTransactions).where(and(eq(loanTransactions.loanId, loan.id), eq(loanTransactions.kind, RECOVERY_KIND))).orderBy(loanTransactions.businessDate, loanTransactions.id);
  const recovered = await recoveredSoFar(db, loan.id);
  const writtenOff = D(declared.writeOffPrincipal).plus(declared.writeOffInterest);
  res.json({ data: rows, meta: { page: 1, pageSize: rows.length, total: rows.length, writtenOff: m(writtenOff), recovered, outstanding: m(writtenOff.minus(recovered)) } });
});

writeOffsRouter.post('/:loanId/recoveries', auditAs('write-off-recovery'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = recoverySchema.parse(req.body);
  const row = await db.transaction(async (tx) => {
    const { loan, declared } = await writtenOffLoan(ctx, zId.parse(req.params.loanId), tx);
    const day = await requireOpenDay(tx, loan.officeId);
    if (body.transType === 'bank' && !body.bankAccountId) throw fieldError('bankAccountId', 'Bank Account is required');
    const outstanding = D(declared.writeOffPrincipal).plus(declared.writeOffInterest).minus(await recoveredSoFar(tx, loan.id));
    if (D(body.amount).lte(0) || D(body.amount).gt(outstanding)) throw rule('LIMIT_EXCEEDED', `Recovery must be between 0 and the written-off amount still unpaid (${m(outstanding)})`);
    const [created] = await tx
      .insert(loanTransactions)
      .values({
        orgId: loan.orgId, officeId: loan.officeId, centerId: loan.centerId, memberId: loan.memberId, loanId: loan.id, businessDate: day.businessDate, kind: RECOVERY_KIND,
        principal: m(0), serviceCharge: m(0), total: body.amount, transType: body.transType, bankAccountId: body.bankAccountId ?? null, chequeNo: body.chequeNo ?? null,
        source: 'special', employeeId: loan.employeeId, remarks: body.remarks ?? null, createdBy: ctx.userId, updatedBy: ctx.userId,
      })
      .returning();
    await markDayDirty(tx, day.id);
    return created as Row;
  });
  res.status(HTTP_CREATED).json({ data: row });
});

writeOffsRouter.delete('/recoveries/:trxId', async (req, res) => {
  const ctx = ctxOf(req);
  await db.transaction(async (tx) => {
    const [trx] = await tx.select().from(loanTransactions).where(and(eq(loanTransactions.id, zId.parse(req.params.trxId)), eq(loanTransactions.kind, RECOVERY_KIND), inArray(loanTransactions.officeId, ctx.officeIds)));
    if (!trx) throw notFound('Recovery');
    const day = await openDay(tx, trx.officeId);
    if (!day || day.businessDate !== trx.businessDate) throw rule('INVALID_STATE', 'Only a recovery of the running work day can be removed; use a correction for earlier days');
    await tx.delete(loanTransactions).where(eq(loanTransactions.id, trx.id));
    await markDayDirty(tx, day.id);
  });
  res.status(HTTP_NO_CONTENT).end();
});

// ---- Close accounts ---------------------------------------------------------------------------------------------
const ACCOUNT_RELATIONS: Record<string, Relation> = { ...PARTY, savingsAccount: { fk: 'savingsAccountId', table: savingsAccounts, fields: ['id', 'accountNo', 'productId', 'openingDate'], nameField: 'accountNo' } };

/** Pays out the whole balance and closes the account on the running work day. */
async function closeAccount(tx: DbOrTx, ctx: Ctx, acc: SavingsAccount, businessDate: string, remarks: string): Promise<Row> {
  if (acc.status !== 'active') throw rule('INVALID_STATE', 'This savings account is already closed');
  const [current] = await tx.select().from(savingsAccounts).where(eq(savingsAccounts.id, acc.id));
  const balance = current?.balance ?? acc.balance;
  if (D(balance).gt(0)) await applySavings(tx, acc.id, { kind: 'withdrawal', source: 'process', withdrawal: balance, businessDate, remarks, userId: ctx.userId });
  await tx.update(savingsAccounts).set({ status: 'closed', closedDate: businessDate, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(savingsAccounts.id, acc.id));
  const [row] = await tx
    .insert(accountCloses)
    .values({ orgId: ctx.orgId, officeId: acc.officeId, centerId: acc.centerId, memberId: acc.memberId, savingsAccountId: acc.id, transactionDate: businessDate, balance, createdBy: ctx.userId, updatedBy: ctx.userId })
    .returning();
  return row as Row;
}

export const accountClosesRouter = Router();
accountClosesRouter.use(requirePage(`${T}.close-accounts`, `${T}.immature-lts`));
accountClosesRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const where = and(eq(accountCloses.orgId, ctx.orgId), inArray(accountCloses.officeId, ctx.officeIds), lq.raw.centerId ? eq(accountCloses.centerId, Number(lq.raw.centerId)) : undefined);
  const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(accountCloses).where(where);
  const rows = await db.select().from(accountCloses).where(where).orderBy(desc(accountCloses.transactionDate), desc(accountCloses.id)).limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  res.json(page(await attach(rows as Row[], ACCOUNT_RELATIONS), lq, count?.total ?? 0));
});
accountClosesRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ savingsAccountId: zId }).parse(req.body);
  const row = await db.transaction(async (tx) => {
    const acc = await savingsInScope(ctx, body.savingsAccountId, tx);
    const day = await requireOpenDay(tx, acc.officeId);
    const closed = await closeAccount(tx, ctx, acc, day.businessDate, 'Account closed');
    await markDayDirty(tx, day.id);
    return closed;
  });
  res.status(HTTP_CREATED).json({ data: (await attach([row], ACCOUNT_RELATIONS))[0] });
});

// ---- Immature LTS (closing a term savings account before maturity) ----------------------------------------------
export const immatureLtsRouter = Router();
immatureLtsRouter.use(requirePage(`${T}.immature-lts`));

interface LtsQuote {
  [key: string]: unknown;
  savingsAccountId: number;
  deposit: string;
  withdraw: string;
  balance: string;
  interestGiven: string;
  calcInterest: string;
  approveInterest: string;
  maturedDate: string | null;
}

/** Interest earned so far on month-end balances at the account's rate, less what was already added. */
async function ltsQuote(tx: DbOrTx, acc: SavingsAccount, asOf: string): Promise<LtsQuote> {
  const [row] = rowsOf(await tx.execute(sql`
    select round(coalesce(sum(coalesce(b.balance_after, 0)), 0) * ${acc.interestRate}::numeric / 1200, 2) as earned
    from generate_series(date_trunc('month', ${acc.openingDate}::date), date_trunc('month', ${asOf}::date) - interval '1 month', interval '1 month') as g(month_start)
    left join lateral (
      select t.balance_after from savings_transactions t
      where t.savings_account_id = ${acc.id} and t.business_date <= (g.month_start + interval '1 month' - interval '1 day')::date
      order by t.business_date desc, t.id desc limit 1) b on true`));
  const earned = D((row?.earned ?? 0) as string).minus(acc.interestTotal);
  const calcInterest = m(earned.gt(0) ? earned : 0);
  return {
    savingsAccountId: acc.id, deposit: acc.depositTotal, withdraw: acc.withdrawalTotal, balance: acc.balance, interestGiven: acc.interestTotal,
    calcInterest, approveInterest: calcInterest, maturedDate: acc.maturedDate,
  };
}

const ltsAccount = async (ctx: Ctx, id: number, tx: DbOrTx = db): Promise<SavingsAccount> => {
  const acc = await savingsInScope(ctx, id, tx);
  if (acc.status !== 'active') throw rule('INVALID_STATE', 'This savings account is already closed');
  return acc;
};
const asOfDay = async (tx: DbOrTx, officeId: number): Promise<string> => (await requireOpenDay(tx, officeId)).businessDate;

immatureLtsRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const acc = await ltsAccount(ctx, zId.parse(req.query.savingsAccountId));
  res.json({ data: await ltsQuote(db, acc, await asOfDay(db, acc.officeId)) });
});
immatureLtsRouter.post('/calc', async (req, res) => {
  const ctx = ctxOf(req);
  const acc = await ltsAccount(ctx, z.object({ savingsAccountId: zId }).parse(req.body).savingsAccountId);
  res.json({ data: await ltsQuote(db, acc, await asOfDay(db, acc.officeId)) });
});
immatureLtsRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ savingsAccountId: zId, approveInterest: zMoney.default('0') }).parse(req.body);
  const out = await db.transaction(async (tx) => {
    const acc = await ltsAccount(ctx, body.savingsAccountId, tx);
    const day = await requireOpenDay(tx, acc.officeId);
    const quote = await ltsQuote(tx, acc, day.businessDate);
    if (D(body.approveInterest).gt(quote.calcInterest)) throw rule('LIMIT_EXCEEDED', `Approved interest cannot be more than the calculated interest (${quote.calcInterest})`);
    if (D(body.approveInterest).gt(0)) {
      await applySavings(tx, acc.id, { kind: 'interest', source: 'process', interest: body.approveInterest, transType: 'transfer', businessDate: day.businessDate, remarks: 'Immature closing interest', userId: ctx.userId });
    }
    const closed = await closeAccount(tx, ctx, acc, day.businessDate, 'Immature closing');
    await markDayDirty(tx, day.id);
    return { ...quote, approveInterest: m(body.approveInterest), paid: closed.balance, close: closed };
  });
  res.status(HTTP_CREATED).json({ data: out });
});

// ---- Expire info ------------------------------------------------------------------------------------------------
export const expireInfosCrud = buildCrud({
  table: expireInfos,
  pageKeys: [`${T}.expire-info`],
  scope: 'office',
  schema: autoSchema(expireInfos, { omit: ['officeId', 'centerId'] }),
  dateColumn: 'expireDate',
  defaultSort: { key: 'expireDate', order: 'desc' },
  relations: { ...PARTY, product: { fk: 'productId', table: products } },
  beforeCreate: async (data, ctx, tx) => {
    const [member] = await tx.select().from(members).where(and(eq(members.id, data.memberId as number), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds)));
    if (!member) throw notFound('Member');
    return { ...data, officeId: member.officeId, centerId: member.centerId };
  },
});
