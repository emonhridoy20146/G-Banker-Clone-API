import { and, eq, isNull, notLike, or, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client.js';
import { accCharts, batchPostings, productAccountMap, products, vouchers } from '../../db/schema/index.js';
import { eachSeries } from '../../lib/async.js';
import { rule } from '../../lib/errors.js';
import { D, m } from '../../lib/money.js';
import { createVoucher } from '../accounts/vouchers.service.js';

interface Item {
  event: string;
  productId: number | null;
  transType: string;
  bankAccountId: number | null;
  amount: string;
}

const LABEL: Record<string, string> = {
  disbursement: 'Loan disbursement',
  principal_collection: 'Loan collection (principal)',
  sc_collection: 'Service charge collection',
  penalty: 'Penalty / fine',
  write_off: 'Loan write-off',
  post_write_off_recovery: 'Write-off loan recovery',
  savings_deposit: 'Savings deposit',
  savings_withdrawal: 'Savings withdrawal',
  savings_interest: 'Interest on savings',
  fee_admission: 'Admission fee',
  fee_passbook: 'Pass book fee',
  fee_loan_form: 'Loan form fee',
  insurance: 'Insurance premium',
  misc: 'Miscellaneous income',
};

type Raw = Record<string, unknown>;
const rowsOf = (result: unknown): Raw[] => (result as { rows: Raw[] }).rows;
const idOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** One accounting movement, or nothing when the amount is zero. */
const item = (event: string, r: Raw, amount: unknown): Item[] =>
  D((amount ?? 0) as string).gt(0)
    ? [{ event, productId: idOrNull(r.product_id), transType: (r.trans_type as string | undefined) ?? 'cash', bankAccountId: idOrNull(r.bank_account_id), amount: m(amount as string) }]
    : [];

const repayment = (r: Raw): Item[] => [...item('principal_collection', r, r.principal), ...item('sc_collection', r, r.sc), ...item('penalty', r, r.fine)];

/** Which accounting events a loan transaction kind produces. Kinds not listed (transfers, corrections) move no money between accounts. */
const LOAN_EVENTS: Record<string, (r: Raw) => Item[]> = {
  disbursement: (r) => item('disbursement', r, r.principal),
  partial_disbursement: (r) => item('disbursement', r, r.principal),
  collection: repayment,
  special_collection: repayment,
  rebate: repayment,
  transfer_settlement: repayment,
  write_off: (r) => item('write_off', r, r.principal),
  post_write_off_recovery: (r) => item('post_write_off_recovery', r, r.total),
};

/** Collects the day's financial movements as (event, product, payment mode, amount). */
async function collect(tx: DbOrTx, officeId: number, date: string): Promise<Item[]> {
  const loanRows = rowsOf(await tx.execute(sql`
      select t.kind, l.product_id, t.trans_type, t.bank_account_id,
             sum(t.principal) as principal, sum(t.service_charge) as sc, sum(t.fine) as fine, sum(t.total) as total
      from loan_transactions t join loans l on l.id = t.loan_id
      where t.office_id = ${officeId} and t.business_date = ${date}
      group by t.kind, l.product_id, t.trans_type, t.bank_account_id`));
  const savingsRows = rowsOf(await tx.execute(sql`
      select a.product_id, t.trans_type, t.bank_account_id,
             sum(t.deposit) as deposit, sum(t.withdrawal) as withdrawal, sum(t.interest) as interest, sum(t.penalty) as penalty
      from savings_transactions t join savings_accounts a on a.id = t.savings_account_id
      where t.office_id = ${officeId} and t.business_date = ${date} and t.kind not in ('opening', 'correction', 'transfer_in', 'member_transfer')
      group by a.product_id, t.trans_type, t.bank_account_id`));
  const feeRows = rowsOf(await tx.execute(sql`
      select sum(admission_fee) as admission, sum(passbook_fee) as passbook, sum(loan_form_fee) as loan_form
      from members where office_id = ${officeId} and approval_date = ${date}`));
  const insuranceRows = rowsOf(await tx.execute(sql`
      select product_id, trans_type, bank_account_id, sum(insurance_amount) as amount
      from loans where office_id = ${officeId} and disburse_date = ${date} and insurance_amount > 0
      group by product_id, trans_type, bank_account_id`));
  const miscRows = rowsOf(await tx.execute(sql`
      select product_id, sum(amount) as amount from miscellaneous_entries
      where office_id = ${officeId} and entry_date = ${date} group by product_id`));
  return [
    ...loanRows.flatMap((r) => LOAN_EVENTS[r.kind as string]?.(r) ?? []),
    ...savingsRows.flatMap((r) => [
      ...item('savings_deposit', r, r.deposit),
      ...item('savings_withdrawal', r, r.withdrawal),
      ...item('savings_interest', { ...r, trans_type: 'transfer', bank_account_id: null }, r.interest),
      ...item('penalty', r, r.penalty),
    ]),
    ...feeRows.flatMap((r) => [...item('fee_admission', {}, r.admission), ...item('fee_passbook', {}, r.passbook), ...item('fee_loan_form', {}, r.loan_form)]),
    ...insuranceRows.flatMap((r) => item('insurance', r, r.amount)),
    ...miscRows.flatMap((r) => item('misc', r, r.amount)),
  ];
}

const voucherTypeOf = (touchesCash: boolean, viaBank: boolean): 'CA' | 'BA' | 'JV' => {
  if (!touchesCash) return 'JV';
  return viaBank ? 'BA' : 'CA';
};

/**
 * Rebuilds the automatic vouchers of one office and business day from its transactions. Safe to run again:
 * the previous automatic vouchers of that day are replaced (vouchers of period processes are kept).
 */
export async function generateAutoVouchers(tx: DbOrTx, ctx: { orgId: number; userId: number }, officeId: number, date: string): Promise<{ vouchers: number; total: string }> {
  await tx
    .delete(vouchers)
    .where(and(eq(vouchers.officeId, officeId), eq(vouchers.trxDate, date), eq(vouchers.isAuto, true), or(isNull(vouchers.sourceModule), notLike(vouchers.sourceModule, 'period:%'))));
  await tx.update(batchPostings).set({ isPosted: false }).where(and(eq(batchPostings.officeId, officeId), eq(batchPostings.trDate, date)));

  const mappings = await tx.select().from(productAccountMap).where(eq(productAccountMap.orgId, ctx.orgId));
  const accounts = new Map((await tx.select().from(accCharts).where(eq(accCharts.orgId, ctx.orgId))).map((a) => [a.id, a]));
  const productCodes = new Map((await tx.select({ id: products.id, code: products.code }).from(products).where(eq(products.orgId, ctx.orgId))).map((p) => [p.id, p.code]));
  const items = await collect(tx, officeId, date);
  const isCashLike = (accountId: number): boolean => !!(accounts.get(accountId)?.isCash || accounts.get(accountId)?.isBank);

  await eachSeries(items, async (entry) => {
    const map = mappings.find((x) => x.event === entry.event && x.productId === entry.productId) ?? mappings.find((x) => x.event === entry.event && x.productId === null);
    if (!map) throw rule('MAPPING_MISSING', `No account mapping for "${LABEL[entry.event] ?? entry.event}". Set it in Setup > Product Mapping.`);
    const cashOnDebit = isCashLike(map.debitAccountId);
    const cashOnCredit = isCashLike(map.creditAccountId);
    const bankId = entry.transType === 'bank' ? entry.bankAccountId : null;
    const debit = bankId !== null && cashOnDebit ? bankId : map.debitAccountId;
    const credit = bankId !== null && cashOnCredit ? bankId : map.creditAccountId;
    const code = entry.productId ? productCodes.get(entry.productId) : undefined;
    await createVoucher(tx, {
      orgId: ctx.orgId, officeId, trxDate: date, voucherType: voucherTypeOf(cashOnDebit || cashOnCredit, bankId !== null),
      description: `Auto - ${LABEL[entry.event] ?? entry.event}${code ? ` - ${code}` : ''}`, isAuto: true, sourceModule: entry.event,
      sourceRef: entry.productId ? String(entry.productId) : null, bankAccountId: bankId,
      lines: [{ accountId: debit, debit: entry.amount }, { accountId: credit, credit: entry.amount }], userId: ctx.userId,
    });
  });

  // Batch posting files of the day: one journal voucher per file.
  const batchRows = await tx.select().from(batchPostings).where(and(eq(batchPostings.officeId, officeId), eq(batchPostings.trDate, date), isNull(batchPostings.voucherId)));
  const fileNos = [...new Set(batchRows.map((r) => r.batchFileNo))];
  await eachSeries(fileNos, (fileNo) =>
    createVoucher(tx, {
      orgId: ctx.orgId, officeId, trxDate: date, voucherType: 'JV', description: `Auto - Batch posting ${fileNo}`, isAuto: true, sourceModule: 'batch', sourceRef: fileNo,
      lines: batchRows.filter((r) => r.batchFileNo === fileNo).map((r) => ({ accountId: r.accountId, debit: r.debit, credit: r.credit, narration: r.narration })), userId: ctx.userId,
    }),
  );
  await tx.update(batchPostings).set({ isPosted: true }).where(and(eq(batchPostings.officeId, officeId), eq(batchPostings.trDate, date)));

  await tx.execute(sql`update loan_transactions set is_posted = true where office_id = ${officeId} and business_date = ${date}`);
  await tx.execute(sql`update savings_transactions set is_posted = true where office_id = ${officeId} and business_date = ${date}`);
  await tx.execute(sql`update miscellaneous_entries set is_posted = true where office_id = ${officeId} and entry_date = ${date}`);
  return { vouchers: items.length + fileNos.length, total: m(items.reduce((a, entry) => a.plus(entry.amount), D(0))) };
}
