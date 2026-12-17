import { and, asc, desc, eq, ilike, inArray, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db, type DbOrTx } from '../../db/client.js';
import { accCharts, centers, loanTransactions, loans, members, miscellaneousEntries, offices, products, savingsAccounts, savingsTransactions } from '../../db/schema/index.js';
import { markDayDirty, openDay, requireOpenDay } from '../../lib/businessDay.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { attach, buildCrud, parseListQuery } from '../../lib/crud.js';
import { mapSeries, eachSeries } from '../../lib/async.js';
import { today as calendarToday } from '../../lib/dates.js';
import { fieldError, notFound, rule } from '../../lib/errors.js';
import { HTTP_CREATED, HTTP_NO_CONTENT } from '../../lib/http.js';
import { likePattern } from '../../lib/sql.js';
import { D, m, sum } from '../../lib/money.js';
import { zId, zMoney, zOptId, zOptText } from '../../lib/zod.js';
import { requireAccess, requirePage } from '../../middleware/auth.js';
import { applyPayment, principalBalance, recoverable, reversePayment, scBalance, splitPayment, type Loan } from './loan.service.js';
import { applySavings, reverseSavings } from './savings.service.js';

type Row = Record<string, unknown>;
const C = 'transactions.collections';
const MAX_SHEET_ROWS = 2000;
const like = (q?: string): string | undefined => (q ? likePattern(q) : undefined);

/** Entries of a date range, or of the open business day when no range is given. */
function dateWindow(column: AnyColumn, raw: Record<string, string>, day: { businessDate: string } | undefined): SQL | undefined {
  if (raw.dateFrom || raw.dateTo) {
    return and(raw.dateFrom ? sql`${column} >= ${raw.dateFrom}` : undefined, raw.dateTo ? sql`${column} <= ${raw.dateTo}` : undefined);
  }
  return day ? sql`${column} = ${day.businessDate}` : undefined;
}

const SPECIAL_KIND_LABEL: Readonly<Record<string, string>> = { rebate: 'Rebate', transfer_settlement: 'Transfer' };
const trxTypeOf = (kind: string, transType: string | null): string => SPECIAL_KIND_LABEL[kind] ?? (transType === 'bank' ? 'Bank' : 'Cash');

async function centerOf(ctx: Ctx, centerId: number, tx: DbOrTx = db) {
  const [center] = await tx.select().from(centers).where(and(eq(centers.id, centerId), eq(centers.orgId, ctx.orgId), inArray(centers.officeId, ctx.officeIds)));
  if (!center) throw fieldError('centerId', 'Samity not found');
  return center;
}
async function loanOf(ctx: Ctx, loanId: number, tx: DbOrTx): Promise<Loan> {
  const [loan] = await tx.select().from(loans).where(and(eq(loans.id, loanId), eq(loans.orgId, ctx.orgId), inArray(loans.officeId, ctx.officeIds)));
  if (!loan) throw fieldError('loanId', 'Loan not found');
  return loan;
}
async function accountOf(ctx: Ctx, accountId: number, tx: DbOrTx) {
  const [acc] = await tx.select().from(savingsAccounts).where(and(eq(savingsAccounts.id, accountId), eq(savingsAccounts.orgId, ctx.orgId), inArray(savingsAccounts.officeId, ctx.officeIds)));
  if (!acc) throw fieldError('savingsAccountId', 'Savings account not found');
  return acc;
}
const transTypeSchema = z.enum(['cash', 'bank', 'Cash', 'Bank']).default('cash').transform((v) => v.toLowerCase());

export const collectionsRouter = Router();

// ============================================================================================== loan sheet
const canLoanSheet = requirePage(`${C}.loan-collections`, `${C}.daily-loan-collections`);
collectionsRouter.get('/loan-sheet', canLoanSheet, async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ centerId: zId, productId: zOptId.optional(), q: z.string().optional(), sort: z.string().optional(), order: z.string().optional() }).parse(req.query);
  const center = await centerOf(ctx, q.centerId);
  const day = await openDay(db, center.officeId);
  const asOf = day?.businessDate ?? calendarToday();
  const pattern = like(q.q);
  const rows = await db
    .select({ loan: loans, memberCode: members.code, memberName: members.name, memberPhone: members.phone, productCode: products.code, productName: products.name })
    .from(loans)
    .innerJoin(members, eq(members.id, loans.memberId))
    .innerJoin(products, eq(products.id, loans.productId))
    .where(and(eq(loans.centerId, center.id), eq(loans.status, 'disbursed'), q.productId ? eq(loans.productId, q.productId) : undefined, pattern ? or(ilike(members.code, pattern), ilike(members.name, pattern)) : undefined))
    .orderBy((q.order === 'desc' ? desc : asc)(q.sort === 'memberName' ? members.name : members.code), asc(products.code));
  const ids = rows.map((r) => r.loan.id);
  const due = await recoverable(db, ids, asOf);
  const today = ids.length && day
    ? await db.select().from(loanTransactions).where(and(inArray(loanTransactions.loanId, ids), eq(loanTransactions.businessDate, day.businessDate), eq(loanTransactions.source, 'sheet')))
    : [];
  const data = rows.map(({ loan, ...r }) => {
    const d = due.get(loan.id);
    const saved = today.find((t) => t.loanId === loan.id);
    // What is still due today excludes what the sheet itself already collected.
    const dueLoan = D(d?.principal ?? 0).plus(saved?.principal ?? 0);
    const dueSc = D(d?.sc ?? 0).plus(saved?.serviceCharge ?? 0);
    return {
      loanId: loan.id, loanNo: loan.loanNo, memberId: loan.memberId, ...r, productId: loan.productId, loanTerm: loan.loanTerm,
      installmentNo: d?.installmentNo ?? loan.installmentsPaid, loanInstallment: loan.loanInstallment, scInstallment: loan.scInstallment,
      dueLoan: m(dueLoan), dueSc: m(dueSc), recoverable: m(dueLoan.plus(dueSc)), principalLoan: loan.principalAmount, loanRepaid: loan.principalPaid,
      principalBalance: m(principalBalance(loan)), scBalance: m(scBalance(loan)), balance: m(principalBalance(loan).plus(scBalance(loan))),
      loanPaid: saved?.principal ?? '0.00', scPaid: saved?.serviceCharge ?? '0.00', total: saved?.total ?? '0.00',
    };
  });
  res.json({ data, meta: { businessDate: day?.businessDate ?? null, dayOpen: !!day, total: data.length } });
});

const loanSheetSchema = z.object({ centerId: zId, rows: z.array(z.object({ loanId: zId, loanPaid: zMoney.default('0.00'), scPaid: zMoney.default('0.00') })).max(MAX_SHEET_ROWS) });
collectionsRouter.post('/loan-sheet', canLoanSheet, async (req, res) => {
  const ctx = ctxOf(req);
  const body = loanSheetSchema.parse(req.body);
  const result = await db.transaction(async (tx) => {
    const center = await centerOf(ctx, body.centerId, tx);
    const day = await requireOpenDay(tx, center.officeId);
    const results = await mapSeries(body.rows, async (row, i) => {
      const loan = await loanOf(ctx, row.loanId, tx);
      if (loan.centerId !== center.id) throw fieldError(`rows.${i}.loanId`, 'This loan belongs to another samity');
      // Saving the sheet again replaces what the sheet saved before for that loan.
      const previous = await tx.select().from(loanTransactions).where(and(eq(loanTransactions.loanId, loan.id), eq(loanTransactions.businessDate, day.businessDate), eq(loanTransactions.source, 'sheet')));
      await eachSeries(previous, (p) => reversePayment(tx, p));
      if (D(row.loanPaid).isZero() && D(row.scPaid).isZero()) return false;
      const fresh = previous.length ? await loanOf(ctx, row.loanId, tx) : loan;
      await applyPayment(tx, fresh, { principal: row.loanPaid, serviceCharge: row.scPaid, kind: 'collection', source: 'sheet', businessDate: day.businessDate, userId: ctx.userId });
      return true;
    });
    await markDayDirty(tx, day.id);
    return { saved: results.filter(Boolean).length, businessDate: day.businessDate };
  });
  res.json({ data: result });
});

// =========================================================================================== savings sheet
const SCHEME_FILTER: Readonly<Record<string, SQL | undefined>> = { monthly: eq(products.paymentFrequency, 'M'), general: sql`${products.paymentFrequency} <> 'M'` };
const canSavingsSheet = requirePage(`${C}.savings-collections`, `${C}.monthly-savings-collections`, `${C}.daily-saving-collections`);
collectionsRouter.get('/savings-sheet', canSavingsSheet, async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ centerId: zId, scheme: z.enum(['general', 'monthly', 'all']).default('all'), productId: zOptId.optional(), q: z.string().optional() }).parse(req.query);
  const center = await centerOf(ctx, q.centerId);
  const day = await openDay(db, center.officeId);
  const pattern = like(q.q);
  const rows = await db
    .select({ acc: savingsAccounts, memberCode: members.code, memberName: members.name, memberPhone: members.phone, productCode: products.code, productName: products.name, frequency: products.paymentFrequency })
    .from(savingsAccounts)
    .innerJoin(members, eq(members.id, savingsAccounts.memberId))
    .innerJoin(products, eq(products.id, savingsAccounts.productId))
    .where(
      and(
        eq(savingsAccounts.centerId, center.id), eq(savingsAccounts.status, 'active'),
        q.productId ? eq(savingsAccounts.productId, q.productId) : undefined,
        SCHEME_FILTER[q.scheme],
        pattern ? or(ilike(members.code, pattern), ilike(members.name, pattern)) : undefined,
      ),
    )
    .orderBy(asc(members.code), asc(products.code), asc(savingsAccounts.accountNo));
  const ids = rows.map((r) => r.acc.id);
  const today = ids.length && day
    ? await db.select().from(savingsTransactions).where(and(inArray(savingsTransactions.savingsAccountId, ids), eq(savingsTransactions.businessDate, day.businessDate), eq(savingsTransactions.source, 'sheet')))
    : [];
  const data = rows.map(({ acc, ...r }) => {
    const saved = today.find((t) => t.savingsAccountId === acc.id);
    return {
      savingsAccountId: acc.id, memberId: acc.memberId, ...r, productId: acc.productId, accountNo: acc.accountNo, installment: acc.savingsInstallment,
      balance: acc.balance, deposit: saved?.deposit ?? '0.00', withdrawal: saved?.withdrawal ?? '0.00',
    };
  });
  res.json({ data, meta: { businessDate: day?.businessDate ?? null, dayOpen: !!day, total: data.length } });
});

const savingsSheetSchema = z.object({ centerId: zId, rows: z.array(z.object({ savingsAccountId: zId, deposit: zMoney.default('0.00'), withdrawal: zMoney.default('0.00') })).max(MAX_SHEET_ROWS) });
collectionsRouter.post('/savings-sheet', canSavingsSheet, async (req, res) => {
  const ctx = ctxOf(req);
  const body = savingsSheetSchema.parse(req.body);
  const result = await db.transaction(async (tx) => {
    const center = await centerOf(ctx, body.centerId, tx);
    const day = await requireOpenDay(tx, center.officeId);
    const results = await mapSeries(body.rows, async (row, i) => {
      const acc = await accountOf(ctx, row.savingsAccountId, tx);
      if (acc.centerId !== center.id) throw fieldError(`rows.${i}.savingsAccountId`, 'This account belongs to another samity');
      const previous = await tx.select().from(savingsTransactions).where(and(eq(savingsTransactions.savingsAccountId, acc.id), eq(savingsTransactions.businessDate, day.businessDate), eq(savingsTransactions.source, 'sheet')));
      await eachSeries(previous, (p) => reverseSavings(tx, p));
      if (D(row.deposit).isZero() && D(row.withdrawal).isZero()) return false;
      await applySavings(tx, acc.id, { deposit: row.deposit, withdrawal: row.withdrawal, kind: D(row.deposit).isZero() ? 'withdrawal' : 'deposit', source: 'sheet', businessDate: day.businessDate, userId: ctx.userId });
      return true;
    });
    await markDayDirty(tx, day.id);
    return { saved: results.filter(Boolean).length, businessDate: day.businessDate };
  });
  res.json({ data: result });
});

// ============================================================================ savings bank interest sheet
const canInterest = requirePage('transactions.corrections-and-others.savings-bankinterest-update-new', 'transactions.corrections-and-others.savingsbankinterestupdate');
collectionsRouter.get('/savings-interest-sheet', canInterest, async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ centerId: zId, q: z.string().optional() }).parse(req.query);
  const center = await centerOf(ctx, q.centerId);
  const day = await openDay(db, center.officeId);
  const pattern = like(q.q);
  const rows = await db
    .select({ acc: savingsAccounts, memberCode: members.code, memberName: members.name, productCode: products.code, productName: products.name })
    .from(savingsAccounts)
    .innerJoin(members, eq(members.id, savingsAccounts.memberId))
    .innerJoin(products, eq(products.id, savingsAccounts.productId))
    .where(and(eq(savingsAccounts.centerId, center.id), eq(savingsAccounts.status, 'active'), pattern ? or(ilike(members.code, pattern), ilike(members.name, pattern)) : undefined))
    .orderBy(asc(members.code), asc(products.code));
  const ids = rows.map((r) => r.acc.id);
  const today = ids.length && day
    ? await db.select().from(savingsTransactions).where(and(inArray(savingsTransactions.savingsAccountId, ids), eq(savingsTransactions.businessDate, day.businessDate), eq(savingsTransactions.source, 'interest_update')))
    : [];
  res.json({
    data: rows.map(({ acc, ...r }) => ({
      savingsAccountId: acc.id, memberId: acc.memberId, ...r, accountNo: acc.accountNo, interestRate: acc.interestRate, balance: acc.balance,
      monthlyInterest: today.find((t) => t.savingsAccountId === acc.id)?.interest ?? '0.00',
    })),
    meta: { businessDate: day?.businessDate ?? null, dayOpen: !!day, total: rows.length },
  });
});
collectionsRouter.post('/savings-interest-sheet', canInterest, async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ centerId: zId, rows: z.array(z.object({ savingsAccountId: zId, monthlyInterest: zMoney.default('0.00') })).max(MAX_SHEET_ROWS) }).parse(req.body);
  const result = await db.transaction(async (tx) => {
    const center = await centerOf(ctx, body.centerId, tx);
    const day = await requireOpenDay(tx, center.officeId);
    const results = await mapSeries(body.rows, async (row) => {
      const acc = await accountOf(ctx, row.savingsAccountId, tx);
      const previous = await tx.select().from(savingsTransactions).where(and(eq(savingsTransactions.savingsAccountId, acc.id), eq(savingsTransactions.businessDate, day.businessDate), eq(savingsTransactions.source, 'interest_update')));
      await eachSeries(previous, (p) => reverseSavings(tx, p));
      if (D(row.monthlyInterest).isZero()) return false;
      await applySavings(tx, acc.id, { interest: row.monthlyInterest, kind: 'interest', source: 'interest_update', transType: 'transfer', businessDate: day.businessDate, userId: ctx.userId });
      return true;
    });
    await markDayDirty(tx, day.id);
    return { saved: results.filter(Boolean).length };
  });
  res.json({ data: result });
});

// ===================================================================== member-wise loan + savings collection
const canMember = requirePage(`${C}.loan-and-saving-collections`);
const memberCollectionSchema = z.object({
  memberId: zId,
  loans: z.array(z.object({ loanId: zId, totalPaid: zMoney.optional(), paid: zMoney.optional() })).default([]),
  savings: z.array(z.object({ savingsAccountId: zId, deposit: zMoney.default('0.00'), withdrawal: zMoney.default('0.00') })).default([]),
});

/** A member's active loans and savings accounts with what is recoverable today. */
collectionsRouter.get('/member/:memberId', canMember, async (req, res) => {
  const ctx = ctxOf(req);
  const [member] = await db.select().from(members).where(and(eq(members.id, Number(req.params.memberId) || 0), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds)));
  if (!member) throw notFound('Member');
  const day = await openDay(db, member.officeId);
  const asOf = day?.businessDate ?? calendarToday();
  const loanRows = await db.select().from(loans).where(and(eq(loans.memberId, member.id), eq(loans.status, 'disbursed'))).orderBy(asc(loans.id));
  const due = await recoverable(db, loanRows.map((l) => l.id), asOf);
  const accRows = await db.select().from(savingsAccounts).where(and(eq(savingsAccounts.memberId, member.id), eq(savingsAccounts.status, 'active'))).orderBy(asc(savingsAccounts.id));
  const withProduct = { product: { fk: 'productId', table: products } };
  res.json({
    data: {
      member: { id: member.id, code: member.code, name: member.name, centerId: member.centerId },
      businessDate: day?.businessDate ?? null,
      loans: (await attach(loanRows as Row[], withProduct)).map((l) => {
        const loan = l as unknown as Loan;
        const d = due.get(loan.id);
        return {
          loanId: loan.id, loanNo: loan.loanNo, product: l.product, productName: (l.product as Row | null)?.name ?? null, loanTerm: loan.loanTerm, loanPaid: loan.principalPaid, scPaid: loan.scPaid,
          recoverable: m(D(d?.principal ?? 0).plus(d?.sc ?? 0)), balance: m(principalBalance(loan).plus(scBalance(loan))), principalBalance: m(principalBalance(loan)),
          scBalance: m(scBalance(loan)), installmentNo: d?.installmentNo ?? loan.installmentsPaid, loanInstallment: loan.loanInstallment, scInstallment: loan.scInstallment,
        };
      }),
      savings: (await attach(accRows as Row[], withProduct)).map((a) => ({
        savingsAccountId: a.id, product: a.product, productName: (a.product as Row | null)?.name ?? null, accountNo: a.accountNo, deposit: a.depositTotal, withdrawal: a.withdrawalTotal,
        balance: a.balance, installment: a.savingsInstallment,
      })),
    },
  });
});

/** The lower grid shows every collection of the day: member-wise entries (editable here) and samity sheet entries (edited on their sheet). */
const GRID_SOURCES = ['member', 'sheet'];

// Today's member-wise entries (the lower grid).
collectionsRouter.get('/', canMember, async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ centerId: zOptId.optional(), memberId: zOptId.optional(), q: z.string().optional() }).parse(req.query);
  const day = await openDay(db, ctx.officeId);
  if (!day) {
    res.json({ data: [], meta: { businessDate: null, dayOpen: false, totals: { totalPaid: '0.00', totalDeposit: '0.00', totalWithdrawal: '0.00', totalRecovery: '0.00' } } });
    return;
  }
  const pattern = like(q.q);
  const filt = (memberCol: typeof loanTransactions.memberId, centerCol: typeof loanTransactions.centerId): (SQL | undefined)[] => [
    q.centerId ? eq(centerCol, q.centerId) : undefined,
    q.memberId ? eq(memberCol, q.memberId) : undefined,
    pattern ? or(ilike(members.code, pattern), ilike(members.name, pattern)) : undefined,
  ];
  const loanRows = await db
    .select({ trx: loanTransactions, memberCode: members.code, memberName: members.name, centerCode: centers.code, productCode: products.code })
    .from(loanTransactions)
    .innerJoin(loans, eq(loans.id, loanTransactions.loanId))
    .innerJoin(members, eq(members.id, loanTransactions.memberId))
    .innerJoin(centers, eq(centers.id, loanTransactions.centerId))
    .innerJoin(products, eq(products.id, loans.productId))
    .where(and(eq(loanTransactions.officeId, ctx.officeId), eq(loanTransactions.businessDate, day.businessDate), inArray(loanTransactions.source, GRID_SOURCES), ...filt(loanTransactions.memberId, loanTransactions.centerId)))
    .orderBy(asc(loanTransactions.id));
  const savRows = await db
    .select({ trx: savingsTransactions, memberCode: members.code, memberName: members.name, centerCode: centers.code, productCode: products.code })
    .from(savingsTransactions)
    .innerJoin(savingsAccounts, eq(savingsAccounts.id, savingsTransactions.savingsAccountId))
    .innerJoin(members, eq(members.id, savingsTransactions.memberId))
    .innerJoin(centers, eq(centers.id, savingsTransactions.centerId))
    .innerJoin(products, eq(products.id, savingsAccounts.productId))
    .where(and(eq(savingsTransactions.officeId, ctx.officeId), eq(savingsTransactions.businessDate, day.businessDate), inArray(savingsTransactions.source, GRID_SOURCES), ...filt(savingsTransactions.memberId as never, savingsTransactions.centerId as never)))
    .orderBy(asc(savingsTransactions.id));
  const data = [
    ...loanRows.map(({ trx, ...r }) => ({ id: `loan-${trx.id}`, type: 'loan', source: trx.source, editable: trx.source === 'member', loanId: trx.loanId, memberId: trx.memberId, samityCode: r.centerCode, ...r, totalPaid: trx.total, loanPaid: trx.principal, scPaid: trx.serviceCharge, deposit: '0.00', withdrawal: '0.00' })),
    ...savRows.map(({ trx, ...r }) => ({ id: `savings-${trx.id}`, type: 'savings', source: trx.source, editable: trx.source === 'member', savingsAccountId: trx.savingsAccountId, memberId: trx.memberId, samityCode: r.centerCode, ...r, totalPaid: '0.00', loanPaid: '0.00', scPaid: '0.00', deposit: trx.deposit, withdrawal: trx.withdrawal })),
  ];
  const totalPaid = sum(data.map((d) => d.totalPaid));
  const totalDeposit = sum(data.map((d) => d.deposit));
  res.json({
    data,
    meta: { businessDate: day.businessDate, dayOpen: true, totals: { totalPaid: m(totalPaid), totalDeposit: m(totalDeposit), totalWithdrawal: m(sum(data.map((d) => d.withdrawal))), totalRecovery: m(totalPaid.plus(totalDeposit)) } },
  });
});

collectionsRouter.post('/', canMember, async (req, res) => {
  const ctx = ctxOf(req);
  const body = memberCollectionSchema.parse(req.body);
  const result = await db.transaction(async (tx) => {
    const [member] = await tx.select().from(members).where(and(eq(members.id, body.memberId), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds)));
    if (!member) throw fieldError('memberId', 'Member not found');
    const day = await requireOpenDay(tx, member.officeId);
    const loanIds = await mapSeries(body.loans, async (l, i) => {
      const total = l.totalPaid ?? l.paid ?? '0.00';
      if (D(total).isZero()) return null;
      const loan = await loanOf(ctx, l.loanId, tx);
      if (loan.memberId !== member.id) throw fieldError(`loans.${i}.loanId`, 'This loan belongs to another member');
      const split = await splitPayment(tx, loan, total);
      const trx = await applyPayment(tx, loan, { principal: split.principal, serviceCharge: split.sc, kind: 'collection', source: 'member', businessDate: day.businessDate, userId: ctx.userId });
      return `loan-${trx.id}`;
    });
    const savingsIds = await mapSeries(body.savings, async (s, i) => {
      if (D(s.deposit).isZero() && D(s.withdrawal).isZero()) return null;
      const acc = await accountOf(ctx, s.savingsAccountId, tx);
      if (acc.memberId !== member.id) throw fieldError(`savings.${i}.savingsAccountId`, 'This account belongs to another member');
      const trx = await applySavings(tx, acc.id, { deposit: s.deposit, withdrawal: s.withdrawal, kind: D(s.deposit).isZero() ? 'withdrawal' : 'deposit', source: 'member', businessDate: day.businessDate, userId: ctx.userId });
      return `savings-${trx.id}`;
    });
    const ids = [...loanIds, ...savingsIds].filter((id): id is string => id !== null);
    if (!ids.length) throw rule('LIMIT_EXCEEDED', 'Enter an amount to collect');
    await markDayDirty(tx, day.id);
    return { ids, businessDate: day.businessDate };
  });
  res.status(HTTP_CREATED).json({ data: result });
});

/** Loads one of today's entries by its `loan-12` / `savings-9` id and checks it can still be changed. */
async function todaysEntry(ctx: Ctx, key: string, tx: DbOrTx, sources: string[]) {
  const [type, rawId] = key.split('-');
  const id = Number(rawId) || 0;
  if (type === 'loan') {
    const [trx] = await tx.select().from(loanTransactions).where(and(eq(loanTransactions.id, id), eq(loanTransactions.orgId, ctx.orgId), inArray(loanTransactions.officeId, ctx.officeIds)));
    if (!trx || !sources.includes(trx.source)) throw notFound('Collection');
    const day = await requireOpenDay(tx, trx.officeId);
    if (trx.businessDate !== day.businessDate) throw rule('PERIOD_CLOSED', 'Only entries of the current business day can be changed. Use the correction pages for earlier days.');
    return { type: 'loan' as const, trx, day };
  }
  if (type === 'savings') {
    const [trx] = await tx.select().from(savingsTransactions).where(and(eq(savingsTransactions.id, id), eq(savingsTransactions.orgId, ctx.orgId), inArray(savingsTransactions.officeId, ctx.officeIds)));
    if (!trx || !sources.includes(trx.source)) throw notFound('Collection');
    const day = await requireOpenDay(tx, trx.officeId);
    if (trx.businessDate !== day.businessDate) throw rule('PERIOD_CLOSED', 'Only entries of the current business day can be changed. Use the correction pages for earlier days.');
    return { type: 'savings' as const, trx, day };
  }
  throw notFound('Collection');
}

collectionsRouter.put('/:key', canMember, async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ totalPaid: zMoney.optional(), deposit: zMoney.optional(), withdrawal: zMoney.optional() }).parse(req.body);
  await db.transaction(async (tx) => {
    const entry = await todaysEntry(ctx, String(req.params.key), tx, ['member']);
    if (entry.type === 'loan') {
      await reversePayment(tx, entry.trx);
      if (body.totalPaid && !D(body.totalPaid).isZero()) {
        const loan = await loanOf(ctx, entry.trx.loanId, tx);
        const split = await splitPayment(tx, loan, body.totalPaid);
        await applyPayment(tx, loan, { principal: split.principal, serviceCharge: split.sc, kind: 'collection', source: 'member', businessDate: entry.day.businessDate, userId: ctx.userId });
      }
    } else {
      await reverseSavings(tx, entry.trx);
      const deposit = body.deposit ?? '0.00';
      const withdrawal = body.withdrawal ?? '0.00';
      if (!D(deposit).isZero() || !D(withdrawal).isZero()) {
        await applySavings(tx, entry.trx.savingsAccountId, { deposit, withdrawal, kind: D(deposit).isZero() ? 'withdrawal' : 'deposit', source: 'member', businessDate: entry.day.businessDate, userId: ctx.userId });
      }
    }
    await markDayDirty(tx, entry.day.id);
  });
  res.json({ data: { ok: true } });
});
collectionsRouter.delete('/:key', canMember, async (req, res) => {
  const ctx = ctxOf(req);
  await db.transaction(async (tx) => {
    const entry = await todaysEntry(ctx, String(req.params.key), tx, ['member']);
    if (entry.type === 'loan') await reversePayment(tx, entry.trx);
    else await reverseSavings(tx, entry.trx);
    await markDayDirty(tx, entry.day.id);
  });
  res.status(HTTP_NO_CONTENT).end();
});

// ================================================================================ special loan collections
export const specialLoanRouter = Router();
const canSpecialLoan = requirePage(`${C}.special-loan-collections`, `${C}.special-loan-collections-rebate`);
const specialLoanSchema = z.object({
  loanId: zId,
  transType: z.string().default('cash').transform((v) => v.toLowerCase()),
  trxType: z.string().optional(),
  totalPaid: zMoney,
  fine: zMoney.optional(),
  bankAccountId: zOptId.optional(),
  chequeNo: zOptText.optional(),
  savingsAccountId: zOptId.optional(),
});

specialLoanRouter.get('/', canSpecialLoan, async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const rebate = lq.raw.kind === 'rebate';
  const day = await openDay(db, ctx.officeId);
  const pattern = like(lq.q);
  const where = and(
    eq(loanTransactions.orgId, ctx.orgId), inArray(loanTransactions.officeId, ctx.officeIds), eq(loanTransactions.source, 'special'),
    rebate ? inArray(loanTransactions.kind, ['rebate', 'transfer_settlement']) : eq(loanTransactions.kind, 'special_collection'),
    dateWindow(loanTransactions.businessDate, lq.raw, day),
    pattern ? or(ilike(members.code, pattern), ilike(members.name, pattern)) : undefined,
  );
  const base = () => db.select({ total: sql<number>`count(*)::int` }).from(loanTransactions).innerJoin(members, eq(members.id, loanTransactions.memberId)).where(where);
  const [{ total } = { total: 0 }] = await base();
  const rows = await db
    .select({
      id: loanTransactions.id, loanId: loanTransactions.loanId, businessDate: loanTransactions.businessDate, officeCode: offices.code, samityCode: centers.code, memberId: members.id,
      memberCode: members.code, memberName: members.name, productCode: products.code, loanTerm: loans.loanTerm, kind: loanTransactions.kind, transType: loanTransactions.transType,
      totalPaid: loanTransactions.total, loanPaid: loanTransactions.principal, scPaid: loanTransactions.serviceCharge, fine: loanTransactions.fine,
    })
    .from(loanTransactions)
    .innerJoin(loans, eq(loans.id, loanTransactions.loanId))
    .innerJoin(members, eq(members.id, loanTransactions.memberId))
    .innerJoin(centers, eq(centers.id, loanTransactions.centerId))
    .innerJoin(offices, eq(offices.id, loanTransactions.officeId))
    .innerJoin(products, eq(products.id, loans.productId))
    .where(where)
    .orderBy(desc(loanTransactions.id))
    .limit(lq.pageSize)
    .offset((lq.page - 1) * lq.pageSize);
  res.json({
    data: rows.map((r) => ({ ...r, memberInfo: `${r.memberCode} - ${r.memberName}`, trxType: trxTypeOf(r.kind, r.transType) })),
    meta: { page: lq.page, pageSize: lq.pageSize, total },
  });
});

specialLoanRouter.post('/', canSpecialLoan, async (req, res) => {
  const ctx = ctxOf(req);
  const body = specialLoanSchema.parse(req.body);
  const mode = (body.trxType ?? body.transType).toLowerCase();
  const trx = await db.transaction(async (tx) => {
    const loan = await loanOf(ctx, body.loanId, tx);
    const day = await requireOpenDay(tx, loan.officeId);
    const total = D(body.totalPaid);
    if (total.lte(0)) throw fieldError('totalPaid', 'TotalPaid is required');
    let result;
    if (mode === 'rebate') {
      // Early settlement: the member pays the whole principal; the unpaid service charge above the amount paid is waived.
      const pBal = principalBalance(loan);
      if (total.lt(pBal)) throw rule('LIMIT_EXCEEDED', `A rebate settlement must cover the loan balance (${m(pBal)})`);
      const scPart = total.minus(pBal);
      if (scPart.gt(scBalance(loan))) throw rule('LIMIT_EXCEEDED', 'Paid amount is more than the outstanding balance of the loan');
      result = await applyPayment(tx, loan, { principal: m(pBal), serviceCharge: m(scPart), rebate: m(scBalance(loan).minus(scPart)), kind: 'rebate', source: 'special', businessDate: day.businessDate, userId: ctx.userId });
    } else if (mode === 'transfer') {
      // Settlement from the member's own savings instead of cash.
      const accounts = await tx.select().from(savingsAccounts).where(and(eq(savingsAccounts.memberId, loan.memberId), eq(savingsAccounts.status, 'active'))).orderBy(desc(savingsAccounts.balance));
      const acc = body.savingsAccountId ? accounts.find((a) => a.id === body.savingsAccountId) : accounts[0];
      if (!acc) throw rule('INSUFFICIENT_BALANCE', 'The member has no savings account to transfer from');
      const split = await splitPayment(tx, loan, body.totalPaid);
      await applySavings(tx, acc.id, { withdrawal: body.totalPaid, kind: 'transfer_out', source: 'special', transType: 'transfer', businessDate: day.businessDate, userId: ctx.userId, remarks: `Loan ${loan.loanNo}` });
      result = await applyPayment(tx, loan, { principal: split.principal, serviceCharge: split.sc, kind: 'transfer_settlement', source: 'special', transType: 'transfer', businessDate: day.businessDate, userId: ctx.userId });
    } else {
      if (mode === 'bank' && !body.bankAccountId) throw fieldError('bankAccountId', 'BankName is required');
      const fine = D(body.fine ?? 0);
      const split = await splitPayment(tx, loan, m(total.minus(fine)));
      result = await applyPayment(tx, loan, {
        principal: split.principal, serviceCharge: split.sc, fine: m(fine), kind: 'special_collection', source: 'special', transType: mode === 'bank' ? 'bank' : 'cash',
        bankAccountId: mode === 'bank' ? body.bankAccountId : null, chequeNo: body.chequeNo, businessDate: day.businessDate, userId: ctx.userId,
      });
    }
    await markDayDirty(tx, day.id);
    return result;
  });
  res.status(HTTP_CREATED).json({ data: trx });
});
specialLoanRouter.delete('/:id', canSpecialLoan, async (req, res) => {
  const ctx = ctxOf(req);
  await db.transaction(async (tx) => {
    const entry = await todaysEntry(ctx, `loan-${req.params.id}`, tx, ['special']);
    if (entry.type !== 'loan') return;
    if (entry.trx.kind === 'transfer_settlement') throw rule('INVALID_STATE', 'A transfer settlement cannot be deleted; reverse it with Loan Corrections');
    await reversePayment(tx, entry.trx);
    await markDayDirty(tx, entry.day.id);
  });
  res.status(HTTP_NO_CONTENT).end();
});

// ============================================================================= special savings collections
export const specialSavingsRouter = Router();
const canSpecialSavings = requirePage(`${C}.special-savings-collections`);
const specialSavingsSchema = z.object({
  savingsAccountId: zId, deposit: zMoney.optional(), savingInstallment: zMoney.optional(), withdrawal: zMoney.default('0.00'), penalty: zMoney.default('0.00'),
  transType: transTypeSchema, bankAccountId: zOptId.optional(), chequeNo: zOptText.optional(),
});

export async function listSavingsEntries(ctx: Ctx, lq: ReturnType<typeof parseListQuery>, source: string) {
  const day = await openDay(db, ctx.officeId);
  const pattern = like(lq.q);
  const where = and(
    eq(savingsTransactions.orgId, ctx.orgId), inArray(savingsTransactions.officeId, ctx.officeIds), eq(savingsTransactions.source, source),
    dateWindow(savingsTransactions.businessDate, lq.raw, day),
    pattern ? or(ilike(members.code, pattern), ilike(members.name, pattern)) : undefined,
  );
  const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)::int` }).from(savingsTransactions).innerJoin(members, eq(members.id, savingsTransactions.memberId)).where(where);
  const rows = await db
    .select({
      id: savingsTransactions.id, savingsAccountId: savingsTransactions.savingsAccountId, businessDate: savingsTransactions.businessDate, officeCode: offices.code, samityCode: centers.code,
      memberId: members.id, memberCode: members.code, memberName: members.name, productCode: products.code, accountNo: savingsAccounts.accountNo, transType: savingsTransactions.transType,
      savingInstallment: savingsTransactions.deposit, deposit: savingsTransactions.deposit, withdrawal: savingsTransactions.withdrawal, penalty: savingsTransactions.penalty,
      monthlyInterest: savingsTransactions.interest, balance: savingsTransactions.balanceAfter,
    })
    .from(savingsTransactions)
    .innerJoin(savingsAccounts, eq(savingsAccounts.id, savingsTransactions.savingsAccountId))
    .innerJoin(members, eq(members.id, savingsTransactions.memberId))
    .innerJoin(centers, eq(centers.id, savingsTransactions.centerId))
    .innerJoin(offices, eq(offices.id, savingsTransactions.officeId))
    .innerJoin(products, eq(products.id, savingsAccounts.productId))
    .where(where)
    .orderBy(desc(savingsTransactions.id))
    .limit(lq.pageSize)
    .offset((lq.page - 1) * lq.pageSize);
  return { data: rows.map((r) => ({ ...r, memberInfo: `${r.memberCode} - ${r.memberName}` })), meta: { page: lq.page, pageSize: lq.pageSize, total } };
}

specialSavingsRouter.get('/', canSpecialSavings, async (req, res) => void res.json(await listSavingsEntries(ctxOf(req), parseListQuery(req), 'special')));
specialSavingsRouter.post('/', canSpecialSavings, async (req, res) => {
  const ctx = ctxOf(req);
  const body = specialSavingsSchema.parse(req.body);
  const deposit = body.deposit ?? body.savingInstallment ?? '0.00';
  const trx = await db.transaction(async (tx) => {
    const acc = await accountOf(ctx, body.savingsAccountId, tx);
    const day = await requireOpenDay(tx, acc.officeId);
    if (body.transType === 'bank' && !body.bankAccountId) throw fieldError('bankAccountId', 'BankName is required');
    const result = await applySavings(tx, acc.id, {
      deposit, withdrawal: body.withdrawal, penalty: body.penalty, kind: D(deposit).isZero() ? 'withdrawal' : 'deposit', source: 'special', transType: body.transType,
      bankAccountId: body.transType === 'bank' ? body.bankAccountId : null, chequeNo: body.chequeNo, businessDate: day.businessDate, userId: ctx.userId,
    });
    await markDayDirty(tx, day.id);
    return result;
  });
  res.status(HTTP_CREATED).json({ data: trx });
});
specialSavingsRouter.delete('/:id', canSpecialSavings, async (req, res) => {
  const ctx = ctxOf(req);
  await db.transaction(async (tx) => {
    const entry = await todaysEntry(ctx, `savings-${req.params.id}`, tx, ['special']);
    if (entry.type !== 'savings') return;
    await reverseSavings(tx, entry.trx);
    await markDayDirty(tx, entry.day.id);
  });
  res.status(HTTP_NO_CONTENT).end();
});

// ================================================================================ savings interest updates
export const savingsInterestRouter = Router();
savingsInterestRouter.get('/', canInterest, async (req, res) => void res.json(await listSavingsEntries(ctxOf(req), parseListQuery(req), 'interest_update')));
savingsInterestRouter.post('/', canInterest, async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ savingsAccountId: zId, monthlyInterest: zMoney, transType: z.string().default('transfer') }).parse(req.body);
  const trx = await db.transaction(async (tx) => {
    const acc = await accountOf(ctx, body.savingsAccountId, tx);
    const day = await requireOpenDay(tx, acc.officeId);
    const result = await applySavings(tx, acc.id, { interest: body.monthlyInterest, kind: 'interest', source: 'interest_update', transType: body.transType.toLowerCase() === 'cash' ? 'cash' : 'transfer', businessDate: day.businessDate, userId: ctx.userId });
    await markDayDirty(tx, day.id);
    return result;
  });
  res.status(HTTP_CREATED).json({ data: trx });
});

// ===================================================================================== miscellaneous entry
export const miscCrud = buildCrud({
  table: miscellaneousEntries,
  pageKeys: [`${C}.miscellaneous-entry`],
  scope: 'office',
  schema: z.object({ memberId: zId, productId: zOptId.optional(), amount: zMoney, remarks: zOptText.optional() }),
  dateColumn: 'entryDate',
  defaultSort: { key: 'id', order: 'desc' },
  relations: {
    office: { fk: 'officeId', table: offices }, center: { fk: 'centerId', table: centers }, member: { fk: 'memberId', table: members }, product: { fk: 'productId', table: products },
  },
  beforeCreate: async (data, ctx, tx) => {
    const [member] = await tx.select().from(members).where(and(eq(members.id, data.memberId), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds)));
    if (!member) throw fieldError('memberId', 'Member not found');
    if (D(data.amount).lte(0)) throw fieldError('amount', 'Amount is required');
    const day = await requireOpenDay(tx, member.officeId);
    await markDayDirty(tx, day.id);
    return { officeId: member.officeId, centerId: member.centerId, entryDate: day.businessDate };
  },
  beforeUpdate: async (data, existing, _ctx, tx) => {
    const day = await requireOpenDay(tx, existing.officeId as number);
    if (existing.entryDate !== day.businessDate) throw rule('PERIOD_CLOSED', 'Only entries of the current business day can be changed');
    delete data.memberId;
    await markDayDirty(tx, day.id);
  },
  beforeDelete: async (existing, _ctx, tx) => {
    const day = await requireOpenDay(tx, existing.officeId as number);
    if (existing.entryDate !== day.businessDate) throw rule('PERIOD_CLOSED', 'Only entries of the current business day can be deleted');
    await markDayDirty(tx, day.id);
  },
});

export { accCharts, requireAccess };
