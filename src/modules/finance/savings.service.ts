import { eq, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client.js';
import { savingsAccounts, savingsTransactions } from '../../db/schema/index.js';
import { rule } from '../../lib/errors.js';
import { D, m } from '../../lib/money.js';

export type SavingsAccount = typeof savingsAccounts.$inferSelect;
export type SavingsTrx = typeof savingsTransactions.$inferSelect;

export interface SavingsInput {
  kind: string;
  source: string;
  businessDate: string;
  deposit?: string | number;
  withdrawal?: string | number;
  interest?: string | number;
  penalty?: string | number;
  transType?: string;
  bankAccountId?: number | null;
  chequeNo?: string | null;
  employeeId?: number | null;
  remarks?: string | null;
  userId: number;
  /** Opening balances and closings may act on accounts that are not active. */
  allowInactive?: boolean;
}

async function lock(tx: DbOrTx, accountId: number): Promise<SavingsAccount> {
  await tx.execute(sql`select id from savings_accounts where id = ${accountId} for update`);
  const [acc] = await tx.select().from(savingsAccounts).where(eq(savingsAccounts.id, accountId));
  if (!acc) throw rule('INVALID_STATE', 'Savings account not found');
  return acc;
}

/** Records a savings movement and updates the running totals of the account. */
export async function applySavings(tx: DbOrTx, accountId: number, input: SavingsInput): Promise<SavingsTrx> {
  const acc = await lock(tx, accountId);
  if (acc.status !== 'active' && !input.allowInactive) throw rule('INVALID_STATE', 'This savings account is closed');
  const deposit = D(input.deposit ?? 0);
  const withdrawal = D(input.withdrawal ?? 0);
  const interest = D(input.interest ?? 0);
  const penalty = D(input.penalty ?? 0);
  if ([deposit, withdrawal, interest, penalty].some((v) => v.lt(0))) throw rule('LIMIT_EXCEEDED', 'Amounts cannot be negative');
  if ([deposit, withdrawal, interest, penalty].every((v) => v.isZero())) throw rule('LIMIT_EXCEEDED', 'Nothing to save');
  const balance = D(acc.balance).plus(deposit).plus(interest).minus(withdrawal).minus(penalty);
  if (balance.lt(0)) throw rule('INSUFFICIENT_BALANCE', `Withdrawal is more than the balance (${acc.balance})`);
  const [trx] = await tx
    .insert(savingsTransactions)
    .values({
      orgId: acc.orgId, officeId: acc.officeId, centerId: acc.centerId, memberId: acc.memberId, savingsAccountId: acc.id, businessDate: input.businessDate,
      kind: input.kind, deposit: m(deposit), withdrawal: m(withdrawal), interest: m(interest), penalty: m(penalty), balanceAfter: m(balance),
      transType: input.transType ?? 'cash', bankAccountId: input.bankAccountId ?? null, chequeNo: input.chequeNo ?? null, source: input.source,
      employeeId: input.employeeId ?? acc.refEmployeeId, remarks: input.remarks ?? null, createdBy: input.userId, updatedBy: input.userId,
    })
    .returning();
  await tx
    .update(savingsAccounts)
    .set({
      depositTotal: m(D(acc.depositTotal).plus(deposit)), withdrawalTotal: m(D(acc.withdrawalTotal).plus(withdrawal)),
      interestTotal: m(D(acc.interestTotal).plus(interest)), penaltyTotal: m(D(acc.penaltyTotal).plus(penalty)),
      monthlyInterest: interest.gt(0) ? m(interest) : acc.monthlyInterest, balance: m(balance), lastTrxDate: input.businessDate, updatedAt: new Date(),
    })
    .where(eq(savingsAccounts.id, acc.id));
  return trx as SavingsTrx;
}

/** Undoes a savings movement of the open day. */
export async function reverseSavings(tx: DbOrTx, trx: SavingsTrx): Promise<void> {
  const acc = await lock(tx, trx.savingsAccountId);
  const balance = D(acc.balance).minus(trx.deposit).minus(trx.interest).plus(trx.withdrawal).plus(trx.penalty);
  if (balance.lt(0)) throw rule('INSUFFICIENT_BALANCE', 'This entry cannot be removed: the balance would become negative');
  await tx.delete(savingsTransactions).where(eq(savingsTransactions.id, trx.id));
  const [last] = await tx.select({ d: sql<string | null>`max(business_date)` }).from(savingsTransactions).where(eq(savingsTransactions.savingsAccountId, acc.id));
  await tx
    .update(savingsAccounts)
    .set({
      depositTotal: m(D(acc.depositTotal).minus(trx.deposit)), withdrawalTotal: m(D(acc.withdrawalTotal).minus(trx.withdrawal)),
      interestTotal: m(D(acc.interestTotal).minus(trx.interest)), penaltyTotal: m(D(acc.penaltyTotal).minus(trx.penalty)), balance: m(balance),
      lastTrxDate: last?.d ?? null, updatedAt: new Date(),
    })
    .where(eq(savingsAccounts.id, acc.id));
}
