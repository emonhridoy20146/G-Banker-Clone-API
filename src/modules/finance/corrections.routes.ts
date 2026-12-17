import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { db, type DbOrTx } from '../../db/client.js';
import {
  correctionLogs, loanSchedules, loanTransactions, loans, members, offices, products, savingsAccounts, savingsTransactions, users,
} from '../../db/schema/index.js';
import { eachSeries } from '../../lib/async.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { parseListQuery } from '../../lib/crud.js';
import { fieldError, rule } from '../../lib/errors.js';
import { D, m, sum } from '../../lib/money.js';
import { zDate, zId, zMoney } from '../../lib/zod.js';
import { requirePage } from '../../middleware/auth.js';
import { applyPayment, buildSchedule, firstDueDate, nextLoanTerm, quoteLoan, reversePayment, type Loan } from './loan.service.js';
import { applySavings, reverseSavings } from './savings.service.js';
import {
  assertPeriodOpen, HTTP_CREATED, loanInScope, logCorrection, memberInScope, partyKeys, rebuildSavingsBalances, refreshDayBooks, savingsInScope, type Row,
} from './shared.js';

const T = 'transactions.corrections-and-others';
const COLLECTION_KINDS = ['collection', 'special_collection'];
const SAVINGS_KINDS = ['deposit', 'withdrawal'];

export const correctionsRouter = Router();

/** History of one kind of correction (the grid under each correction form). */
const history =
  (kind: string): RequestHandler =>
  async (req, res) => {
    const ctx = ctxOf(req);
    const lq = parseListQuery(req);
    const where = and(eq(correctionLogs.orgId, ctx.orgId), eq(correctionLogs.kind, kind), inArray(correctionLogs.officeId, ctx.officeIds));
    const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(correctionLogs).where(where);
    const rows = await db
      .select({
        id: correctionLogs.id, officeCode: offices.code, officeName: offices.name, userName: users.fullName, businessDate: correctionLogs.businessDate,
        createdAt: correctionLogs.createdAt, before: correctionLogs.before, after: correctionLogs.after,
      })
      .from(correctionLogs)
      .leftJoin(users, eq(users.id, correctionLogs.userId))
      .leftJoin(offices, eq(offices.id, correctionLogs.officeId))
      .where(where)
      .orderBy(desc(correctionLogs.createdAt))
      .limit(lq.pageSize)
      .offset((lq.page - 1) * lq.pageSize);
    res.json({ data: rows, meta: { page: lq.page, pageSize: lq.pageSize, total: count?.total ?? 0 } });
  };

/** Offices whose books changed: each one is refreshed once. */
const refreshOffices = (tx: DbOrTx, ctx: Ctx, officeIds: number[], date: string): Promise<void> =>
  eachSeries([...new Set(officeIds)], (officeId) => refreshDayBooks(tx, ctx, officeId, date));

// ---- Loan corrections -----------------------------------------------------------------------------------------
const canLoan = requirePage(`${T}.loan-corrections`);
const loanEntries = (tx: DbOrTx, loanId: number, date: string) =>
  tx.select().from(loanTransactions).where(and(eq(loanTransactions.loanId, loanId), eq(loanTransactions.businessDate, date), inArray(loanTransactions.kind, COLLECTION_KINDS)));

correctionsRouter.get('/loan-installments', canLoan, history('loan_installments'));
correctionsRouter.get('/loan-installments/source', canLoan, async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ loanId: zId, errorDate: zDate }).parse(req.query);
  const loan = await loanInScope(ctx, q.loanId);
  const entries = await loanEntries(db, loan.id, q.errorDate);
  res.json({ data: { loanId: loan.id, errorDate: q.errorDate, loanInstallment: m(sum(entries.map((e) => e.principal))), intInstallment: m(sum(entries.map((e) => e.serviceCharge))), entries: entries.length } });
});

const loanCorrectionSchema = z.object({
  from: z.object({ loanId: zId, errorDate: zDate }),
  to: z.object({ loanId: zId, loanInstallment: zMoney, intInstallment: zMoney }),
});
correctionsRouter.post('/loan-installments', canLoan, async (req, res) => {
  const ctx = ctxOf(req);
  const body = loanCorrectionSchema.parse(req.body);
  const out = await db.transaction(async (tx) => {
    const source = await loanInScope(ctx, body.from.loanId, tx, 'from.loanId');
    await loanInScope(ctx, body.to.loanId, tx, 'to.loanId');
    await assertPeriodOpen(tx, source.officeId, body.from.errorDate);
    const entries = await loanEntries(tx, source.id, body.from.errorDate);
    const [first] = entries;
    if (!first) throw rule('INVALID_STATE', `No collection of loan ${source.loanNo} exists on ${body.from.errorDate}`);
    const before = {
      ...(await partyKeys(tx, source.memberId, source.productId)), loanId: source.id, loanNo: source.loanNo, trxDate: body.from.errorDate,
      loanPaid: m(sum(entries.map((e) => e.principal))), intPaid: m(sum(entries.map((e) => e.serviceCharge))),
    };
    await eachSeries(entries, (entry) => reversePayment(tx, entry));
    const target = await loanInScope(ctx, body.to.loanId, tx, 'to.loanId');
    if (D(body.to.loanInstallment).plus(body.to.intInstallment).gt(0)) {
      await applyPayment(tx, target, {
        principal: body.to.loanInstallment, serviceCharge: body.to.intInstallment, kind: first.kind, source: first.source, businessDate: body.from.errorDate,
        transType: first.transType, bankAccountId: first.bankAccountId, chequeNo: first.chequeNo, employeeId: first.employeeId, remarks: 'correction', userId: ctx.userId,
      });
    }
    await refreshOffices(tx, ctx, [source.officeId, target.officeId], body.from.errorDate);
    const after = {
      ...(await partyKeys(tx, target.memberId, target.productId)), loanId: target.id, loanNo: target.loanNo, trxDate: body.from.errorDate,
      loanPaid: m(body.to.loanInstallment), intPaid: m(body.to.intInstallment),
    };
    await logCorrection(tx, ctx, { kind: 'loan_installments', officeId: source.officeId, businessDate: body.from.errorDate, refTable: 'loans', refId: source.id, before, after });
    return { before, after };
  });
  res.status(HTTP_CREATED).json({ data: out });
});

// ---- Savings corrections --------------------------------------------------------------------------------------
const canSavings = requirePage(`${T}.savings-corrections`);
const savingsEntries = (tx: DbOrTx, accountId: number, date: string) =>
  tx.select().from(savingsTransactions).where(and(eq(savingsTransactions.savingsAccountId, accountId), eq(savingsTransactions.businessDate, date), inArray(savingsTransactions.kind, SAVINGS_KINDS)));

correctionsRouter.get('/savings-installments', canSavings, history('savings_installments'));
correctionsRouter.get('/savings-installments/source', canSavings, async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ savingsAccountId: zId, errorDate: zDate }).parse(req.query);
  const acc = await savingsInScope(ctx, q.savingsAccountId);
  const entries = await savingsEntries(db, acc.id, q.errorDate);
  res.json({ data: { savingsAccountId: acc.id, errorDate: q.errorDate, deposit: m(sum(entries.map((e) => e.deposit))), withdrawal: m(sum(entries.map((e) => e.withdrawal))), entries: entries.length } });
});

const savingsCorrectionSchema = z.object({
  from: z.object({ savingsAccountId: zId, errorDate: zDate }),
  to: z.object({ savingsAccountId: zId, deposit: zMoney.default('0'), withdrawal: zMoney.default('0') }),
});
correctionsRouter.post('/savings-installments', canSavings, async (req, res) => {
  const ctx = ctxOf(req);
  const body = savingsCorrectionSchema.parse(req.body);
  const out = await db.transaction(async (tx) => {
    const source = await savingsInScope(ctx, body.from.savingsAccountId, tx, 'from.savingsAccountId');
    const target = await savingsInScope(ctx, body.to.savingsAccountId, tx, 'to.savingsAccountId');
    await assertPeriodOpen(tx, source.officeId, body.from.errorDate);
    const entries = await savingsEntries(tx, source.id, body.from.errorDate);
    const [first] = entries;
    if (!first) throw rule('INVALID_STATE', `No savings entry of this account exists on ${body.from.errorDate}`);
    const before = {
      ...(await partyKeys(tx, source.memberId, source.productId)), savingsAccountId: source.id, trxDate: body.from.errorDate,
      deposit: m(sum(entries.map((e) => e.deposit))), withdrawal: m(sum(entries.map((e) => e.withdrawal))),
    };
    await eachSeries(entries, (entry) => reverseSavings(tx, entry));
    const amounts = [
      { kind: 'deposit', deposit: body.to.deposit, withdrawal: '0' },
      { kind: 'withdrawal', deposit: '0', withdrawal: body.to.withdrawal },
    ].filter((a) => D(a.deposit).plus(a.withdrawal).gt(0));
    await eachSeries(amounts, (a) =>
      applySavings(tx, target.id, {
        ...a, source: first.source, businessDate: body.from.errorDate, transType: first.transType, bankAccountId: first.bankAccountId, chequeNo: first.chequeNo,
        employeeId: first.employeeId, remarks: 'correction', userId: ctx.userId,
      }),
    );
    await eachSeries([...new Set([source.id, target.id])], (id) => rebuildSavingsBalances(tx, id));
    await refreshOffices(tx, ctx, [source.officeId, target.officeId], body.from.errorDate);
    const after = { ...(await partyKeys(tx, target.memberId, target.productId)), savingsAccountId: target.id, trxDate: body.from.errorDate, deposit: m(body.to.deposit), withdrawal: m(body.to.withdrawal) };
    await logCorrection(tx, ctx, { kind: 'savings_installments', officeId: source.officeId, businessDate: body.from.errorDate, refTable: 'savings_accounts', refId: source.id, before, after });
    return { before, after };
  });
  res.status(HTTP_CREATED).json({ data: out });
});

// ---- Disburse corrections -------------------------------------------------------------------------------------
const canDisburse = requirePage(`${T}.disburse-corrections`);
const loanBrief = (loan: Loan): Row => ({ loanId: loan.id, loanNo: loan.loanNo, memberId: loan.memberId, productId: loan.productId, principalAmount: loan.principalAmount, disburseDate: loan.disburseDate });

correctionsRouter.get('/disbursements', canDisburse, history('disbursements'));
correctionsRouter.get('/disbursements/source', canDisburse, async (req, res) => {
  const q = z.object({ loanId: zId, errorDate: zDate.optional() }).parse(req.query);
  res.json({ data: loanBrief(await loanInScope(ctxOf(req), q.loanId)) });
});

const disburseCorrectionSchema = z.object({ from: z.object({ loanId: zId, errorDate: zDate.optional() }), to: z.object({ memberId: zId, productId: zId }) });
correctionsRouter.post('/disbursements', canDisburse, async (req, res) => {
  const ctx = ctxOf(req);
  const body = disburseCorrectionSchema.parse(req.body);
  const out = await db.transaction(async (tx) => {
    const loan = await loanInScope(ctx, body.from.loanId, tx, 'from.loanId');
    if (loan.status !== 'disbursed' || !loan.disburseDate) throw rule('INVALID_STATE', 'Only a disbursed loan can be corrected');
    if (body.from.errorDate && body.from.errorDate !== loan.disburseDate) throw fieldError('from.errorDate', `This loan was disbursed on ${loan.disburseDate}`);
    if (D(loan.principalPaid).plus(loan.scPaid).gt(0)) throw rule('INVALID_STATE', 'This loan already has collections. Correct the collections first.');
    await assertPeriodOpen(tx, loan.officeId, loan.disburseDate);
    const member = await memberInScope(ctx, body.to.memberId, tx, 'to.memberId');
    if (member.status !== 'active') throw rule('INVALID_STATE', 'Only an approved, active member can get a loan');
    const [product] = await tx.select().from(products).where(and(eq(products.id, body.to.productId), eq(products.orgId, ctx.orgId)));
    if (!product || product.productType !== 'loan') throw fieldError('to.productId', 'Choose a loan product');
    const [other] = await tx
      .select({ loanNo: loans.loanNo })
      .from(loans)
      .where(and(eq(loans.memberId, member.id), eq(loans.productId, product.id), inArray(loans.status, ['proposed', 'approved', 'disbursed']), sql`${loans.id} <> ${loan.id}`));
    if (other) throw rule('OPEN_LOAN_EXISTS', `This member already has an open loan of this product (${other.loanNo})`);
    const quote = quoteLoan(product, loan.principalAmount);
    const sameProduct = product.id === loan.productId;
    const [row] = await tx
      .update(loans)
      .set({
        memberId: member.id, centerId: member.centerId, officeId: member.officeId, productId: product.id, scRate: product.scRate, duration: quote.duration,
        frequencyMode: product.paymentFrequency, loanInstallment: quote.loanInstallment, scInstallment: quote.scInstallment, scTotal: quote.scTotal,
        loanTerm: sameProduct && member.id === loan.memberId ? loan.loanTerm : await nextLoanTerm(tx, member.id, product), updatedBy: ctx.userId, updatedAt: new Date(),
      })
      .where(eq(loans.id, loan.id))
      .returning();
    const updated = row as Loan;
    await buildSchedule(tx, updated, product, sameProduct && loan.installmentStartDate ? loan.installmentStartDate : firstDueDate(product, loan.disburseDate));
    const [lastDue] = await tx.select({ d: sql<string | null>`max(${loanSchedules.dueDate})` }).from(loanSchedules).where(eq(loanSchedules.loanId, loan.id));
    await tx.update(loans).set({ expiryDate: lastDue?.d ?? null }).where(eq(loans.id, loan.id));
    await tx.update(loanTransactions).set({ memberId: member.id, centerId: member.centerId, officeId: member.officeId }).where(eq(loanTransactions.loanId, loan.id));
    await refreshOffices(tx, ctx, [loan.officeId, member.officeId], loan.disburseDate);
    const before = { ...(await partyKeys(tx, loan.memberId, loan.productId)), ...loanBrief(loan) };
    const after = { ...(await partyKeys(tx, updated.memberId, updated.productId)), ...loanBrief(updated) };
    await logCorrection(tx, ctx, { kind: 'disbursements', officeId: loan.officeId, businessDate: loan.disburseDate, refTable: 'loans', refId: loan.id, before, after });
    return { before, after };
  });
  res.status(HTTP_CREATED).json({ data: out });
});

// ---- Saving summary correction ----------------------------------------------------------------------------------
const canSummary = requirePage(`${T}.savingsummarycorrection`, `${T}.saving-summary-correction-list`);
correctionsRouter.get('/savings-accounts', canSummary, history('savings_accounts'));

const summaryCorrectionSchema = z.object({ from: z.object({ savingsAccountId: zId }), to: z.object({ memberId: zId, productId: zId }) });
correctionsRouter.post('/savings-accounts', canSummary, async (req, res) => {
  const ctx = ctxOf(req);
  const body = summaryCorrectionSchema.parse(req.body);
  const out = await db.transaction(async (tx) => {
    const acc = await savingsInScope(ctx, body.from.savingsAccountId, tx, 'from.savingsAccountId');
    const member = await memberInScope(ctx, body.to.memberId, tx, 'to.memberId');
    const [product] = await tx.select().from(products).where(and(eq(products.id, body.to.productId), eq(products.orgId, ctx.orgId)));
    if (!product || product.productType !== 'savings') throw fieldError('to.productId', 'Choose a savings product');
    if (member.id === acc.memberId && product.id === acc.productId) throw rule('INVALID_STATE', 'The account already belongs to this member and product');
    const [next] = await tx
      .select({ n: sql<number>`coalesce(max(${savingsAccounts.accountNo}), 0)::int + 1` })
      .from(savingsAccounts)
      .where(and(eq(savingsAccounts.memberId, member.id), eq(savingsAccounts.productId, product.id)));
    const [row] = await tx
      .update(savingsAccounts)
      .set({ memberId: member.id, centerId: member.centerId, officeId: member.officeId, productId: product.id, accountNo: next?.n ?? 1, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(eq(savingsAccounts.id, acc.id))
      .returning();
    await tx.update(savingsTransactions).set({ memberId: member.id, centerId: member.centerId, officeId: member.officeId }).where(eq(savingsTransactions.savingsAccountId, acc.id));
    const [oldMember] = await tx.select({ code: members.code, name: members.name }).from(members).where(eq(members.id, acc.memberId));
    const before = { savingsAccountId: acc.id, memberId: acc.memberId, memberCode: oldMember?.code, memberName: oldMember?.name, productId: acc.productId, accountNo: acc.accountNo, balance: acc.balance };
    const after = { savingsAccountId: acc.id, memberId: member.id, memberCode: member.code, memberName: member.name, productId: product.id, accountNo: row?.accountNo, balance: acc.balance };
    await logCorrection(tx, ctx, { kind: 'savings_accounts', officeId: acc.officeId, businessDate: null, refTable: 'savings_accounts', refId: acc.id, before, after });
    return { before, after };
  });
  res.status(HTTP_CREATED).json({ data: out });
});
