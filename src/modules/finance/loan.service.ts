import { and, asc, desc, eq, inArray, lte, ne, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client.js';
import { holidays, loanSchedules, loanTransactions, loans, products, settings } from '../../db/schema/index.js';
import { addDays, addMonths, weekday } from '../../lib/dates.js';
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

const PERIODS_PER_YEAR: Record<string, number> = { D: 365, W: 52, M: 12 };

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
  const loanInst = (loanFactor.gt(0) ? P.mul(loanFactor) : P.div(n)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const rows: LoanQuote['installments'] = [];
  let remaining = P;
  let scTotal = new Decimal(0);

  if (product.scCalcMethod === 'D') {
    const periodic = D(product.scRate).div(100).div(PERIODS_PER_YEAR[product.paymentFrequency] ?? 12);
    for (let i = 1; i <= n; i++) {
      const principalDue = i === n ? remaining : min(loanInst, remaining);
      const scDue = remaining.mul(periodic).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      rows.push({ installmentNo: i, principalDue: m(principalDue), scDue: m(scDue) });
      remaining = remaining.minus(principalDue);
      scTotal = scTotal.plus(scDue);
    }
    const firstSc = rows[0]?.scDue ?? '0.00';
    return { loanInstallment: m(loanInst), scInstallment: firstSc, duration: n, scRate: product.scRate, scTotal: m(scTotal), totalPayable: m(P.plus(scTotal)), installments: rows };
  }

  const scInst = (scFactor.gt(0) ? P.mul(scFactor) : P.mul(D(product.scRate)).div(100).div(n)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const flatTotal = scFactor.gt(0) ? scInst.mul(n) : P.mul(D(product.scRate)).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  let scRemaining = flatTotal;
  for (let i = 1; i <= n; i++) {
    const principalDue = i === n ? remaining : min(loanInst, remaining);
    const scDue = i === n ? scRemaining : min(scInst, scRemaining);
    rows.push({ installmentNo: i, principalDue: m(principalDue), scDue: m(scDue) });
    remaining = remaining.minus(principalDue);
    scRemaining = scRemaining.minus(scDue);
  }
  return { loanInstallment: m(loanInst), scInstallment: m(scInst), duration: n, scRate: product.scRate, scTotal: m(flatTotal), totalPayable: m(P.plus(flatTotal)), installments: rows };
}

/** Due dates: daily skips weekly holidays and listed holidays, weekly keeps the weekday, monthly the day of month. */
export async function dueDates(tx: DbOrTx, orgId: number, officeId: number, frequency: string, firstDue: string, count: number): Promise<string[]> {
  const out: string[] = [];
  if (frequency === 'M') {
    for (let i = 0; i < count; i++) out.push(addMonths(firstDue, i));
    return out;
  }
  if (frequency === 'W') {
    for (let i = 0; i < count; i++) out.push(addDays(firstDue, i * 7));
    return out;
  }
  const [weekly] = await tx.select().from(settings).where(and(eq(settings.orgId, orgId), eq(settings.key, 'holiday.weekly')));
  const weeklyOff = new Set<number>(Array.isArray(weekly?.value) ? (weekly.value as number[]) : [5]);
  const listed = new Set(
    (await tx.select({ d: holidays.holidayDate, officeId: holidays.officeId }).from(holidays).where(and(eq(holidays.orgId, orgId), sql`${holidays.holidayDate} >= ${firstDue}`)))
      .filter((h) => h.officeId === null || h.officeId === officeId)
      .map((h) => h.d),
  );
  let d = firstDue;
  let guard = 0;
  while (out.length < count && guard++ < count * 3 + 400) {
    if (!weeklyOff.has(weekday(d)) && !listed.has(d)) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export const firstDueDate = (product: Product, disburseDate: string): string => {
  const start = addDays(disburseDate, product.gracePeriod);
  return product.paymentFrequency === 'M' ? addMonths(start, 1) : product.paymentFrequency === 'W' ? addDays(start, 7) : addDays(start, 1);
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
  const out = new Map<number, { principal: string; sc: string; installmentNo: number; overduePrincipal: string }>();
  if (!loanIds.length) return out;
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
  for (const r of rows) out.set(r.loanId, { principal: m(r.principal), sc: m(r.sc), installmentNo: r.installmentNo, overduePrincipal: m(r.overduePrincipal) });
  return out;
}

/** Splits one amount into service charge and principal, oldest instalment first (service charge before principal). */
export async function splitPayment(tx: DbOrTx, loan: Loan, total: string | number): Promise<{ principal: string; sc: string }> {
  let left = D(total);
  if (left.gt(principalBalance(loan).plus(scBalance(loan)))) throw rule('LIMIT_EXCEEDED', 'Paid amount is more than the outstanding balance of the loan');
  const rows = await tx.select().from(loanSchedules).where(eq(loanSchedules.loanId, loan.id)).orderBy(asc(loanSchedules.installmentNo));
  let principal = new Decimal(0);
  let sc = new Decimal(0);
  for (const r of rows) {
    if (left.lte(0)) break;
    const s = min(left, D(r.scDue).minus(r.scPaid));
    left = left.minus(s);
    sc = sc.plus(s);
    const p = min(left, D(r.principalDue).minus(r.principalPaid));
    left = left.minus(p);
    principal = principal.plus(p);
  }
  if (left.gt(0)) principal = principal.plus(left); // schedule rounding remainder
  return { principal: m(principal), sc: m(sc) };
}

async function distribute(tx: DbOrTx, loanId: number, principal: Decimal, sc: Decimal, date: string, direction: 1 | -1): Promise<void> {
  const rows = await tx.select().from(loanSchedules).where(eq(loanSchedules.loanId, loanId)).orderBy(direction === 1 ? asc(loanSchedules.installmentNo) : desc(loanSchedules.installmentNo));
  let p = principal;
  let s = sc;
  for (const r of rows) {
    if (p.lte(0) && s.lte(0)) break;
    const pRoom = direction === 1 ? D(r.principalDue).minus(r.principalPaid) : D(r.principalPaid);
    const sRoom = direction === 1 ? D(r.scDue).minus(r.scPaid) : D(r.scPaid);
    const dp = min(p, pRoom);
    const ds = min(s, sRoom);
    if (dp.isZero() && ds.isZero()) continue;
    const newP = D(r.principalPaid).plus(dp.mul(direction));
    const newS = D(r.scPaid).plus(ds.mul(direction));
    const full = newP.gte(r.principalDue) && newS.gte(r.scDue);
    await tx.update(loanSchedules).set({ principalPaid: m(newP), scPaid: m(newS), paidDate: full ? date : null }).where(eq(loanSchedules.id, r.id));
    p = p.minus(dp);
    s = s.minus(ds);
  }
  // Anything that did not fit (advance beyond the schedule) stays on the loan totals only.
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

async function refreshLoanTotals(tx: DbOrTx, loan: Loan, businessDate: string | null): Promise<Loan> {
  const [paid] = await tx
    .select({ n: sql<number>`count(*) filter (where ${loanSchedules.principalPaid} >= ${loanSchedules.principalDue} and ${loanSchedules.scPaid} >= ${loanSchedules.scDue})::int` })
    .from(loanSchedules)
    .where(eq(loanSchedules.loanId, loan.id));
  const [last] = await tx.select({ d: sql<string | null>`max(${loanTransactions.businessDate})` }).from(loanTransactions).where(and(eq(loanTransactions.loanId, loan.id), ne(loanTransactions.kind, 'disbursement')));
  const done = principalBalance(loan).lte(0) && scBalance(loan).lte(0);
  const status = loan.status === 'disbursed' && done ? 'paid_off' : loan.status === 'paid_off' && !done ? 'disbursed' : loan.status;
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

const rebateOf = (trx: LoanTrx): Decimal => {
  const match = /^rebate:(\d+(?:\.\d+)?)/.exec(trx.remarks ?? '');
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
