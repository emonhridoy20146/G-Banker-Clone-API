import { and, asc, desc, eq, inArray, lte, ne, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client.js';
import { holidays, loanSchedules, loanTransactions, loans, products, settings } from '../../db/schema/index.js';
import { addDays, addMonths, weekday } from '../../lib/dates.js';
import { eachSeries } from '../../lib/async.js';
import { rule } from '../../lib/errors.js';
import { D, Decimal, m, min, sum } from '../../lib/money.js';

export type Loan = typeof loans.$inferSelect;
export type Product = typeof products.$inferSelect;
export type LoanTrx = typeof loanTransactions.$inferSelect;

export interface LoanQuote {
  loanInstallment: string;
  scInstallment: string;
  duration: number;
  scRate: string;
  scTotal: string;
  totalPayable: string;
  installments: Array<{ installmentNo: number; principalDue: string; scDue: string }>;
}

const CENTS = 2;
const PERCENT = 100;
const DAYS_PER_YEAR = 365;
const WEEKS_PER_YEAR = 52;
const MONTHS_PER_YEAR = 12;
const DAYS_PER_WEEK = 7;
const FRIDAY = 5;
/** How far ahead the daily schedule looks for working days: three calendar days per instalment plus a year. */
const SEARCH_DAYS_PER_INSTALMENT = 3;
const SEARCH_EXTRA_DAYS = 400;
const PERIODS_PER_YEAR: Record<string, number> = { D: DAYS_PER_YEAR, W: WEEKS_PER_YEAR, M: MONTHS_PER_YEAR };

const round2 = (x: Decimal): Decimal => x.toDecimalPlaces(CENTS, Decimal.ROUND_HALF_UP);
/** 1, 2, … n */
const serials = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
type Installment = LoanQuote['installments'][number];

/**
 * Instalment plan of a loan.
 *
 * Flat method (F): every instalment is `principal x loanInstallmentFactor` of principal (the last one takes
 * the remainder) plus `principal x scInstallmentFactor` of service charge; total service charge is the sum of
 * the service-charge instalments. Without factors the product falls back to equal instalments and
 * `principal x rate%` of service charge.
 * Declining method (D): equal principal instalments, service charge on the outstanding balance per period.
 */
export function quoteLoan(product: Product, principal: string | number): LoanQuote {
  const P = D(principal);
  const n = Math.max(1, product.duration);
  const loanFactor = D(product.loanInstallmentFactor);
  const scFactor = D(product.scInstallmentFactor);
  const loanInst = round2(loanFactor.gt(0) ? P.mul(loanFactor) : P.div(n));

  if (product.scCalcMethod === 'D') {
    const periodic = D(product.scRate).div(PERCENT).div(PERIODS_PER_YEAR[product.paymentFrequency] ?? MONTHS_PER_YEAR);
    const plan = serials(n).reduce(
      (acc, i) => {
        const principalDue = i === n ? acc.remaining : min(loanInst, acc.remaining);
        const scDue = round2(acc.remaining.mul(periodic));
        return { remaining: acc.remaining.minus(principalDue), scTotal: acc.scTotal.plus(scDue), rows: [...acc.rows, { installmentNo: i, principalDue: m(principalDue), scDue: m(scDue) }] };
      },
      { remaining: P, scTotal: new Decimal(0), rows: [] as Installment[] },
    );
    const firstSc = plan.rows[0]?.scDue ?? '0.00';
    return { loanInstallment: m(loanInst), scInstallment: firstSc, duration: n, scRate: product.scRate, scTotal: m(plan.scTotal), totalPayable: m(P.plus(plan.scTotal)), installments: plan.rows };
  }

  const scInst = round2(scFactor.gt(0) ? P.mul(scFactor) : P.mul(D(product.scRate)).div(PERCENT).div(n));
  const flatTotal = scFactor.gt(0) ? scInst.mul(n) : round2(P.mul(D(product.scRate)).div(PERCENT));
  const plan = serials(n).reduce(
    (acc, i) => {
      const principalDue = i === n ? acc.remaining : min(loanInst, acc.remaining);
      const scDue = i === n ? acc.scRemaining : min(scInst, acc.scRemaining);
      return { remaining: acc.remaining.minus(principalDue), scRemaining: acc.scRemaining.minus(scDue), rows: [...acc.rows, { installmentNo: i, principalDue: m(principalDue), scDue: m(scDue) }] };
    },
    { remaining: P, scRemaining: flatTotal, rows: [] as Installment[] },
  );
  return { loanInstallment: m(loanInst), scInstallment: m(scInst), duration: n, scRate: product.scRate, scTotal: m(flatTotal), totalPayable: m(P.plus(flatTotal)), installments: plan.rows };
}

/** Due dates: daily skips weekly holidays and listed holidays, weekly keeps the weekday, monthly the day of month. */
export async function dueDates(tx: DbOrTx, orgId: number, officeId: number, frequency: string, firstDue: string, count: number): Promise<string[]> {
  if (frequency === 'M') return Array.from({ length: count }, (_, i) => addMonths(firstDue, i));
  if (frequency === 'W') return Array.from({ length: count }, (_, i) => addDays(firstDue, i * DAYS_PER_WEEK));
  const [weekly] = await tx.select().from(settings).where(and(eq(settings.orgId, orgId), eq(settings.key, 'holiday.weekly')));
  const weeklyOff = new Set<number>(Array.isArray(weekly?.value) ? (weekly.value as number[]) : [FRIDAY]);
  const listed = new Set(
    (await tx.select({ d: holidays.holidayDate, officeId: holidays.officeId }).from(holidays).where(and(eq(holidays.orgId, orgId), sql`${holidays.holidayDate} >= ${firstDue}`)))
      .filter((h) => h.officeId === null || h.officeId === officeId)
      .map((h) => h.d),
  );
  return Array.from({ length: count * SEARCH_DAYS_PER_INSTALMENT + SEARCH_EXTRA_DAYS }, (_, i) => addDays(firstDue, i))
    .filter((d) => !weeklyOff.has(weekday(d)) && !listed.has(d))
    .slice(0, count);
}

const FIRST_DUE: Readonly<Record<string, (d: string) => string>> = { M: (d) => addMonths(d, 1), W: (d) => addDays(d, DAYS_PER_WEEK) };
export const firstDueDate = (product: Product, disburseDate: string): string => {
  const start = addDays(disburseDate, product.gracePeriod);
  const next = FIRST_DUE[product.paymentFrequency] ?? ((d: string): string => addDays(d, 1));
  return next(start);
};

/** (Re)builds the schedule for the loan's current principal, keeping what has already been paid. */
export async function buildSchedule(tx: DbOrTx, loan: Loan, product: Product, firstDue: string): Promise<LoanQuote> {
  const quote = quoteLoan(product, loan.principalAmount);
  const dates = await dueDates(tx, loan.orgId, loan.officeId, product.paymentFrequency, firstDue, quote.installments.length);
  await tx.delete(loanSchedules).where(eq(loanSchedules.loanId, loan.id));
  let principalPaid = D(loan.principalPaid);
  let scPaid = D(loan.scPaid);
  const rows = quote.installments.map((row, i) => {
    const p = min(principalPaid, row.principalDue);
    const s = min(scPaid, row.scDue);
    principalPaid = principalPaid.minus(p);
    scPaid = scPaid.minus(s);
    return { loanId: loan.id, installmentNo: row.installmentNo, dueDate: dates[i] ?? (dates[dates.length - 1] as string), principalDue: row.principalDue, scDue: row.scDue, principalPaid: m(p), scPaid: m(s) };
  });
  if (rows.length) await tx.insert(loanSchedules).values(rows);
  return quote;
}

export const principalBalance = (loan: Loan): Decimal => D(loan.principalAmount).minus(loan.principalPaid);
export const scBalance = (loan: Loan): Decimal => Decimal.max(0, D(loan.scTotal).minus(loan.scPaid).minus(loan.rebateAmount));

/** What is due up to a date and not yet paid (overdue + current instalment). */
export async function recoverable(tx: DbOrTx, loanIds: number[], asOf: string): Promise<Map<number, { principal: string; sc: string; installmentNo: number; overduePrincipal: string }>> {
  if (!loanIds.length) return new Map();
  const rows = await tx
    .select({
      loanId: loanSchedules.loanId,
      principal: sql<string>`coalesce(sum(${loanSchedules.principalDue} - ${loanSchedules.principalPaid}), 0)`,
      sc: sql<string>`coalesce(sum(${loanSchedules.scDue} - ${loanSchedules.scPaid}), 0)`,
      installmentNo: sql<number>`coalesce(max(${loanSchedules.installmentNo}), 0)::int`,
      overduePrincipal: sql<string>`coalesce(sum(case when ${loanSchedules.dueDate} < ${asOf} then ${loanSchedules.principalDue} - ${loanSchedules.principalPaid} else 0 end), 0)`,
    })
    .from(loanSchedules)
    .where(and(inArray(loanSchedules.loanId, loanIds), lte(loanSchedules.dueDate, asOf)))
    .groupBy(loanSchedules.loanId);
  return new Map(rows.map((r) => [r.loanId, { principal: m(r.principal), sc: m(r.sc), installmentNo: r.installmentNo, overduePrincipal: m(r.overduePrincipal) }]));
}

/** Splits one amount into service charge and principal, oldest instalment first (service charge before principal). */
export async function splitPayment(tx: DbOrTx, loan: Loan, total: string | number): Promise<{ principal: string; sc: string }> {
  const amount = D(total);
  if (amount.gt(principalBalance(loan).plus(scBalance(loan)))) throw rule('LIMIT_EXCEEDED', 'Paid amount is more than the outstanding balance of the loan');
  const rows = await tx.select().from(loanSchedules).where(eq(loanSchedules.loanId, loan.id)).orderBy(asc(loanSchedules.installmentNo));
  const split = rows.reduce(
    (acc, r) => {
      if (acc.left.lte(0)) return acc;
      const s = min(acc.left, D(r.scDue).minus(r.scPaid));
      const p = min(acc.left.minus(s), D(r.principalDue).minus(r.principalPaid));
      return { left: acc.left.minus(s).minus(p), principal: acc.principal.plus(p), sc: acc.sc.plus(s) };
    },
    { left: amount, principal: new Decimal(0), sc: new Decimal(0) },
  );
  // A remainder left after the last instalment is schedule rounding and goes to principal.
  const principal = split.left.gt(0) ? split.principal.plus(split.left) : split.principal;
  return { principal: m(principal), sc: m(split.sc) };
}

async function distribute(tx: DbOrTx, loanId: number, principal: Decimal, sc: Decimal, date: string, direction: 1 | -1): Promise<void> {
  const rows = await tx.select().from(loanSchedules).where(eq(loanSchedules.loanId, loanId)).orderBy(direction === 1 ? asc(loanSchedules.installmentNo) : desc(loanSchedules.installmentNo));
  const plan = rows.reduce(
    (acc, r) => {
      if (acc.p.lte(0) && acc.s.lte(0)) return acc;
      const pRoom = direction === 1 ? D(r.principalDue).minus(r.principalPaid) : D(r.principalPaid);
      const sRoom = direction === 1 ? D(r.scDue).minus(r.scPaid) : D(r.scPaid);
      const dp = min(acc.p, pRoom);
      const ds = min(acc.s, sRoom);
      if (dp.isZero() && ds.isZero()) return acc;
      const newP = D(r.principalPaid).plus(dp.mul(direction));
      const newS = D(r.scPaid).plus(ds.mul(direction));
      const full = newP.gte(r.principalDue) && newS.gte(r.scDue);
      return { p: acc.p.minus(dp), s: acc.s.minus(ds), updates: [...acc.updates, { id: r.id, principalPaid: m(newP), scPaid: m(newS), paidDate: full ? date : null }] };
    },
    { p: principal, s: sc, updates: [] as { id: number; principalPaid: string; scPaid: string; paidDate: string | null }[] },
  );
  // Anything that did not fit (advance beyond the schedule) stays on the loan totals only.
  await eachSeries(plan.updates, ({ id, ...values }) => tx.update(loanSchedules).set(values).where(eq(loanSchedules.id, id)));
}

export interface PaymentInput {
  principal: string | number;
  serviceCharge: string | number;
  fine?: string | number;
  rebate?: string | number;
  kind: string;
  source: string;
  businessDate: string;
  transType?: string;
  bankAccountId?: number | null;
  chequeNo?: string | null;
  employeeId?: number | null;
  remarks?: string | null;
  userId: number;
}

/** A loan with nothing left to pay is paid off; a paid-off loan that owes again (after a reversal) is active again. */
const nextStatus = (status: string, done: boolean): string => {
  if (status === 'disbursed' && done) return 'paid_off';
  if (status === 'paid_off' && !done) return 'disbursed';
  return status;
};

async function refreshLoanTotals(tx: DbOrTx, loan: Loan, businessDate: string | null): Promise<Loan> {
  const [paid] = await tx
    .select({ n: sql<number>`count(*) filter (where ${loanSchedules.principalPaid} >= ${loanSchedules.principalDue} and ${loanSchedules.scPaid} >= ${loanSchedules.scDue})::int` })
    .from(loanSchedules)
    .where(eq(loanSchedules.loanId, loan.id));
  const [last] = await tx.select({ d: sql<string | null>`max(${loanTransactions.businessDate})` }).from(loanTransactions).where(and(eq(loanTransactions.loanId, loan.id), ne(loanTransactions.kind, 'disbursement')));
  const done = principalBalance(loan).lte(0) && scBalance(loan).lte(0);
  const status = nextStatus(loan.status, done);
  const [updated] = await tx
    .update(loans)
    .set({
      principalPaid: loan.principalPaid, scPaid: loan.scPaid, finePaid: loan.finePaid, rebateAmount: loan.rebateAmount,
      installmentsPaid: paid?.n ?? 0, lastTrxDate: last?.d ?? null, status, paidOffDate: status === 'paid_off' ? (loan.paidOffDate ?? businessDate) : null, updatedAt: new Date(),
    })
    .where(eq(loans.id, loan.id))
    .returning();
  return updated as Loan;
}

/** Records a repayment against a disbursed loan and updates schedule and running totals. */
export async function applyPayment(tx: DbOrTx, loan: Loan, input: PaymentInput): Promise<LoanTrx> {
  if (loan.status !== 'disbursed') throw rule('INVALID_STATE', `Loan ${loan.loanNo} is not an active loan`);
  const principal = D(input.principal);
  const sc = D(input.serviceCharge);
  const fine = D(input.fine ?? 0);
  const rebate = D(input.rebate ?? 0);
  if (principal.lt(0) || sc.lt(0) || fine.lt(0) || rebate.lt(0)) throw rule('LIMIT_EXCEEDED', 'Amounts cannot be negative');
  if (principal.isZero() && sc.isZero() && fine.isZero() && rebate.isZero()) throw rule('LIMIT_EXCEEDED', 'Nothing to collect');
  if (principal.gt(principalBalance(loan))) throw rule('LIMIT_EXCEEDED', `Loan paid (${m(principal)}) is more than the loan balance (${m(principalBalance(loan))})`);
  if (sc.plus(rebate).gt(scBalance(loan))) throw rule('LIMIT_EXCEEDED', `Service charge paid (${m(sc)}) is more than the service charge balance (${m(scBalance(loan))})`);

  await distribute(tx, loan.id, principal, sc, input.businessDate, 1);
  const [installment] = await tx.select({ n: sql<number>`coalesce(max(${loanSchedules.installmentNo}) filter (where ${loanSchedules.principalPaid} > 0 or ${loanSchedules.scPaid} > 0), 0)::int` }).from(loanSchedules).where(eq(loanSchedules.loanId, loan.id));
  const [trx] = await tx
    .insert(loanTransactions)
    .values({
      orgId: loan.orgId, officeId: loan.officeId, centerId: loan.centerId, memberId: loan.memberId, loanId: loan.id, businessDate: input.businessDate, kind: input.kind,
      principal: m(principal), serviceCharge: m(sc), fine: m(fine), total: m(sum([principal, sc, fine])), installmentNo: installment?.n ?? null,
      transType: input.transType ?? 'cash', bankAccountId: input.bankAccountId ?? null, chequeNo: input.chequeNo ?? null, source: input.source,
      employeeId: input.employeeId ?? loan.employeeId, remarks: rebate.gt(0) ? `rebate:${m(rebate)}${input.remarks ? ` ${input.remarks}` : ''}` : (input.remarks ?? null),
      createdBy: input.userId, updatedBy: input.userId,
    })
    .returning();
  await refreshLoanTotals(
    tx,
    {
      ...loan,
      principalPaid: m(D(loan.principalPaid).plus(principal)), scPaid: m(D(loan.scPaid).plus(sc)), finePaid: m(D(loan.finePaid).plus(fine)),
      rebateAmount: m(D(loan.rebateAmount).plus(rebate)),
    },
    input.businessDate,
  );
  return trx as LoanTrx;
}

/**
 * The rebate amount written at the start of a repayment's remarks.
 * Example: "rebate:150.00 early settlement" gives 150.00; "paid by son" gives nothing.
 * https://regex101.com/?regex=%5Erebate%3A(%5Cd%2B(%3F%3A%5C.%5Cd%2B)%3F)&testString=rebate%3A150.00%20early%20settlement
 */
const REBATE_REMARK = /^rebate:(\d+(?:\.\d+)?)/;
const rebateOf = (trx: LoanTrx): Decimal => {
  const match = REBATE_REMARK.exec(trx.remarks ?? '');
  return D(match?.[1] ?? 0);
};

/** Undoes a repayment of the open day (used by edit / delete and by re-saving a collection sheet). */
export async function reversePayment(tx: DbOrTx, trx: LoanTrx): Promise<void> {
  const [loan] = await tx.select().from(loans).where(eq(loans.id, trx.loanId));
  if (!loan) return;
  await distribute(tx, loan.id, D(trx.principal), D(trx.serviceCharge), trx.businessDate, -1);
  await tx.delete(loanTransactions).where(eq(loanTransactions.id, trx.id));
  await refreshLoanTotals(
    tx,
    {
      ...loan,
      principalPaid: m(D(loan.principalPaid).minus(trx.principal)), scPaid: m(D(loan.scPaid).minus(trx.serviceCharge)), finePaid: m(D(loan.finePaid).minus(trx.fine)),
      rebateAmount: m(Decimal.max(0, D(loan.rebateAmount).minus(rebateOf(trx)))),
    },
    null,
  );
}

/** Next loan cycle of a member for a main product (rejected proposals do not count). */
export async function nextLoanTerm(tx: DbOrTx, memberId: number, product: Product): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(${loans.loanTerm}), 0)::int` })
    .from(loans)
    .innerJoin(products, eq(products.id, loans.productId))
    .where(and(eq(loans.memberId, memberId), ne(loans.status, 'rejected'), product.mainProductCode ? eq(products.mainProductCode, product.mainProductCode) : eq(loans.productId, product.id)));
  return (row?.n ?? 0) + 1;
}
