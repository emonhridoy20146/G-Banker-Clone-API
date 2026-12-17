import { and, eq, inArray, sql } from 'drizzle-orm';
import type { RequestHandler } from 'express';
import { db, type DbOrTx } from '../../db/client.js';
import { businessDays, centers, correctionLogs, loans, members, periodClosings, products, savingsAccounts } from '../../db/schema/index.js';
import { markDayDirty } from '../../lib/businessDay.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError, rule } from '../../lib/errors.js';
import { repostClosedDate } from '../accounts/routes.js';
import { generateAutoVouchers } from '../process/autoVouchers.js';
import type { Loan } from './loan.service.js';
import type { SavingsAccount } from './savings.service.js';

export type Row = Record<string, unknown>;
export type Member = typeof members.$inferSelect;
export type Center = typeof centers.$inferSelect;

export const HTTP_CREATED = 201;
export const HTTP_NO_CONTENT = 204;

export const rowsOf = (result: unknown): Row[] => (result as { rows: Row[] }).rows;

/**
 * Turns a search text into an ILIKE pattern, escaping the wildcard characters.
 * Example: "50%_a" becomes "%50\%\_a%"; plain "rahim" becomes "%rahim%".
 * https://regex101.com/?regex=%5B%25_%5C%5C%5D&testString=50%25_a
 */
export const likePattern = (q: string): string => `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;

export async function loanInScope(ctx: Ctx, loanId: number, tx: DbOrTx = db, path = 'loanId'): Promise<Loan> {
  const [loan] = await tx.select().from(loans).where(and(eq(loans.id, loanId), eq(loans.orgId, ctx.orgId), inArray(loans.officeId, ctx.officeIds)));
  if (!loan) throw fieldError(path, 'Loan not found');
  return loan;
}

export async function savingsInScope(ctx: Ctx, accountId: number, tx: DbOrTx = db, path = 'savingsAccountId'): Promise<SavingsAccount> {
  const [acc] = await tx.select().from(savingsAccounts).where(and(eq(savingsAccounts.id, accountId), eq(savingsAccounts.orgId, ctx.orgId), inArray(savingsAccounts.officeId, ctx.officeIds)));
  if (!acc) throw fieldError(path, 'Savings account not found');
  return acc;
}

export async function memberInScope(ctx: Ctx, memberId: number, tx: DbOrTx = db, path = 'memberId'): Promise<Member> {
  const [member] = await tx.select().from(members).where(and(eq(members.id, memberId), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds)));
  if (!member) throw fieldError(path, 'Member not found');
  return member;
}

export async function centerInScope(ctx: Ctx, centerId: number, tx: DbOrTx = db, path = 'centerId'): Promise<Center> {
  const [center] = await tx.select().from(centers).where(and(eq(centers.id, centerId), eq(centers.orgId, ctx.orgId), inArray(centers.officeId, ctx.officeIds)));
  if (!center) throw fieldError(path, 'Samity not found');
  return center;
}

/** A date inside a closed month can no longer be corrected. */
export async function assertPeriodOpen(tx: DbOrTx, officeId: number, date: string): Promise<void> {
  const [row] = await tx.select({ d: sql<string | null>`max(${periodClosings.periodEnd})` }).from(periodClosings).where(and(eq(periodClosings.officeId, officeId), eq(periodClosings.kind, 'month')));
  if (row?.d && date <= row.d) throw rule('PERIOD_CLOSED', `The month up to ${row.d} is closed. Entries of ${date} cannot be changed.`);
}

/**
 * After a correction on a business date: a running day only needs its processes run again, a completed day
 * gets its automatic vouchers and ledger rebuilt at once so the books stay in step with the transactions.
 */
export async function refreshDayBooks(tx: DbOrTx, ctx: Ctx, officeId: number, date: string): Promise<void> {
  const [day] = await tx.select().from(businessDays).where(and(eq(businessDays.officeId, officeId), eq(businessDays.businessDate, date)));
  if (!day) throw rule('INVALID_STATE', `${date} was not a work day of this office`);
  if (day.status === 'open') {
    await markDayDirty(tx, day.id);
    return;
  }
  await generateAutoVouchers(tx, ctx, officeId, date);
  await repostClosedDate(tx, officeId, date);
}

export interface CorrectionEntry {
  kind: string;
  officeId: number;
  businessDate: string | null;
  refTable: string;
  refId: number;
  before: Row;
  after: Row;
}

export async function logCorrection(tx: DbOrTx, ctx: Ctx, entry: CorrectionEntry): Promise<void> {
  await tx.insert(correctionLogs).values({ orgId: ctx.orgId, userId: ctx.userId, ...entry });
}

/** Recalculates the running balance column of a savings account after entries were changed in the past. */
export async function rebuildSavingsBalances(tx: DbOrTx, accountId: number): Promise<void> {
  await tx.execute(sql`
    update savings_transactions t set balance_after = r.running
    from (select id, sum(deposit + interest - withdrawal - penalty) over (order by business_date, id) as running
          from savings_transactions where savings_account_id = ${accountId}) r
    where r.id = t.id`);
}

/** Names the action recorded in the audit trail for a route (default is create / update / delete). */
export const auditAs =
  (action: string): RequestHandler =>
  (_req, res, next) => {
    Object.assign(res.locals, { auditAction: action });
    next();
  };

/** Who and what a correction is about, in the keys the audit-log screens show. */
export async function partyKeys(tx: DbOrTx, memberId: number, productId: number): Promise<Row> {
  const [row] = await tx
    .select({ memberCode: members.code, memberName: members.name, centerCode: centers.code, centerName: centers.name })
    .from(members)
    .innerJoin(centers, eq(centers.id, members.centerId))
    .where(eq(members.id, memberId));
  const [product] = await tx.select({ productCode: products.code, productName: products.name }).from(products).where(eq(products.id, productId));
  return { ...row, ...product };
}
