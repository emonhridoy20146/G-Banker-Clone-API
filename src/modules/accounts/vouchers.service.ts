import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client.js';
import { accCharts, officeAccountMap, voucherLines, vouchers } from '../../db/schema/index.js';
import { yearOf } from '../../lib/dates.js';
import { fieldError, rule } from '../../lib/errors.js';
import { nextCounter } from '../../lib/counters.js';
import { D, m, sum } from '../../lib/money.js';

export interface VoucherLineInput {
  accountId: number;
  debit?: string | number;
  credit?: string | number;
  narration?: string | null;
}
export interface VoucherInput {
  orgId: number;
  officeId: number;
  trxDate: string;
  voucherType: 'CA' | 'BA' | 'JV';
  description?: string | null;
  reference?: string | null;
  bankAccountId?: number | null;
  reconPurposeCode?: string | null;
  isAuto?: boolean;
  sourceModule?: string | null;
  sourceRef?: string | null;
  lines: VoucherLineInput[];
  userId?: number;
}

/** The cash-in-hand account an office uses for cash vouchers (first mapped cash account by code). */
export async function officeCashAccount(tx: DbOrTx, orgId: number, officeId: number): Promise<number> {
  const [mapped] = await tx
    .select({ id: accCharts.id })
    .from(accCharts)
    .innerJoin(officeAccountMap, and(eq(officeAccountMap.accountId, accCharts.id), eq(officeAccountMap.officeId, officeId)))
    .where(and(eq(accCharts.orgId, orgId), eq(accCharts.isCash, true), eq(accCharts.isTransaction, true)))
    .orderBy(asc(accCharts.code))
    .limit(1);
  if (mapped) return mapped.id;
  const [any] = await tx.select({ id: accCharts.id }).from(accCharts).where(and(eq(accCharts.orgId, orgId), eq(accCharts.isCash, true), eq(accCharts.isTransaction, true))).orderBy(asc(accCharts.code)).limit(1);
  if (!any) throw rule('MAPPING_MISSING', 'No cash account exists in the chart of accounts');
  return any.id;
}

/** Normalises lines: merges nothing, drops zero lines, checks accounts and the debit = credit rule. */
async function prepareLines(tx: DbOrTx, input: VoucherInput): Promise<Array<{ accountId: number; debit: string; credit: string; narration: string | null }>> {
  const lines = input.lines
    .map((l) => ({ accountId: l.accountId, debit: m(l.debit ?? 0), credit: m(l.credit ?? 0), narration: l.narration ?? null }))
    .filter((l) => !(D(l.debit).isZero() && D(l.credit).isZero()));
  if (!lines.length) throw fieldError('lines', 'Add at least one line');
  const twoSided = lines.findIndex((l) => !D(l.debit).isZero() && !D(l.credit).isZero());
  if (twoSided >= 0) throw fieldError(`lines.${twoSided}`, 'A line is either debit or credit');
  const ids = [...new Set(lines.map((l) => l.accountId))];
  const found = await tx.select().from(accCharts).where(and(eq(accCharts.orgId, input.orgId), inArray(accCharts.id, ids)));
  const byId = new Map(found.map((a) => [a.id, a]));
  lines.forEach((l, i) => {
    const acc = byId.get(l.accountId);
    if (!acc) throw fieldError(`lines.${i}.accountId`, 'Account not found');
    if (!acc.isTransaction || !acc.isActive) throw fieldError(`lines.${i}.accountId`, `${acc.code} - ${acc.name} is not a transaction account`);
  });
  const debit = sum(lines.map((l) => l.debit));
  const credit = sum(lines.map((l) => l.credit));
  if (!debit.eq(credit)) throw rule('VOUCHER_NOT_BALANCED', `Debit (${m(debit)}) and credit (${m(credit)}) are not equal`);
  return lines;
}

/**
 * For cash and bank vouchers the user enters only the "other side"; the cash / bank line that balances the
 * voucher is added here.
 */
export async function withContraLine(tx: DbOrTx, input: VoucherInput): Promise<VoucherLineInput[]> {
  if (input.voucherType === 'JV') return input.lines;
  const diff = sum(input.lines.map((l) => l.debit ?? 0)).minus(sum(input.lines.map((l) => l.credit ?? 0)));
  if (diff.isZero()) return input.lines;
  let contra: number;
  if (input.voucherType === 'BA') {
    if (!input.bankAccountId) throw fieldError('bankAccountId', 'Bank Account is required');
    contra = input.bankAccountId;
  } else {
    contra = await officeCashAccount(tx, input.orgId, input.officeId);
  }
  return [...input.lines, diff.gt(0) ? { accountId: contra, credit: m(diff) } : { accountId: contra, debit: m(diff.abs()) }];
}

const sideOf = (lines: VoucherLineInput[]): string => {
  const hasDebit = lines.some((l) => !D(l.debit ?? 0).isZero());
  const hasCredit = lines.some((l) => !D(l.credit ?? 0).isZero());
  if (hasDebit && hasCredit) return 'journal';
  return hasDebit ? 'debit' : 'credit';
};

export async function createVoucher(tx: DbOrTx, input: VoucherInput) {
  const side = sideOf(input.lines);
  const lines = await prepareLines(tx, { ...input, lines: await withContraLine(tx, input) });
  const year = yearOf(input.trxDate);
  const seq = await nextCounter(tx, input.orgId, `voucher:${input.officeId}`, String(year));
  const total = m(sum(lines.map((l) => l.debit)));
  const [voucher] = await tx
    .insert(vouchers)
    .values({
      orgId: input.orgId, officeId: input.officeId, voucherNo: `${seq}-${year}`, seq, fiscalYear: year, trxDate: input.trxDate,
      voucherType: input.voucherType, side, description: input.description ?? null, reference: input.reference ?? null,
      bankAccountId: input.bankAccountId ?? null, reconPurposeCode: input.reconPurposeCode ?? null, isAuto: !!input.isAuto,
      sourceModule: input.sourceModule ?? null, sourceRef: input.sourceRef ?? null, totalDebit: total, totalCredit: total,
      createdBy: input.userId, updatedBy: input.userId,
    })
    .returning();
  const v = voucher as typeof vouchers.$inferSelect;
  await tx.insert(voucherLines).values(lines.map((l, i) => ({ voucherId: v.id, lineNo: i + 1, ...l })));
  return v;
}

/** Replaces the lines (and header fields) of an existing, manual voucher. */
export async function replaceVoucher(tx: DbOrTx, voucherId: number, input: VoucherInput) {
  const side = sideOf(input.lines);
  const lines = await prepareLines(tx, { ...input, lines: await withContraLine(tx, input) });
  const total = m(sum(lines.map((l) => l.debit)));
  await tx.delete(voucherLines).where(eq(voucherLines.voucherId, voucherId));
  await tx.insert(voucherLines).values(lines.map((l, i) => ({ voucherId, lineNo: i + 1, ...l })));
  const [voucher] = await tx
    .update(vouchers)
    .set({
      voucherType: input.voucherType, side, description: input.description ?? null, reference: input.reference ?? null,
      bankAccountId: input.bankAccountId ?? null, reconPurposeCode: input.reconPurposeCode ?? null, totalDebit: total, totalCredit: total,
      isPosted: false, postedAt: null, updatedBy: input.userId, updatedAt: new Date(),
    })
    .where(eq(vouchers.id, voucherId))
    .returning();
  return voucher as typeof vouchers.$inferSelect;
}
