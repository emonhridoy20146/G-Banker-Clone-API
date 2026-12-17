import { sql, type SQL } from 'drizzle-orm';
import { addDays } from '../../lib/dates.js';
import { D, m } from '../../lib/money.js';
import { band, date, idList, money, query, SL, table, text, type ReportBody, type ReportBuilder, type ReportScope, type Row } from './engine.js';

const LEVEL_COLUMNS = ['first_id', 'second_id', 'third_id', 'fourth_id', 'fifth_id'];
const ROOT_ASSET = '1';
const ROOT_LIABILITY = '2';
const ROOT_INCOME = '3';
const ROOT_EXPENDITURE = '4';
const YEAR_CLOSING = 'period:year-closing';

const period = (s: ReportScope) => ({
  offices: idList(s.officeIds),
  from: s.params.dateFrom ?? s.params.dateTo ?? s.businessDate,
  to: s.params.dateTo ?? s.params.date ?? s.businessDate,
});

/**
 * The account a line is reported under: the account itself, or its ancestor at the chosen level
 * ("Acc Level" 1-5). Without a level every transaction account is listed.
 */
const reportAccount = (s: ReportScope): SQL => {
  const column = LEVEL_COLUMNS[Number(s.params.accLevel) - 1];
  return column ? sql`case when a.level <= ${Number(s.params.accLevel)} then a.id else coalesce(a.${sql.raw(column)}, a.id) end` : sql`a.id`;
};

/** Filter on one account chosen in the "Account Code" box (id or code), including everything below it. */
const accountFilter = (s: ReportScope): SQL => {
  const value = s.params.accountCode;
  if (!value) return sql``;
  return sql` and exists (select 1 from acc_charts pick where (pick.id::text = ${value} or pick.code = ${value}) and pick.org_id = a.org_id
    and pick.id in (a.id, a.first_id, a.second_id, a.third_id, a.fourth_id, a.fifth_id))`;
};

// ---- vouchers --------------------------------------------------------------------------------------------------
const vouchersReport: ReportBuilder = async (s) => {
  const p = period(s);
  const type = s.params.voucherType ? sql` and v.voucher_type = ${s.params.voucherType}` : sql``;
  const one = s.params.voucherNo && s.params.viewAll !== 'true' ? sql` and (v.voucher_no = ${s.params.voucherNo} or v.id::text = ${s.params.voucherNo})` : sql``;
  return table({
    groupBy: 'voucher', groupTotalLabel: 'Voucher Total',
    columns: [text('accountCode', 'Account Code'), text('accountName', 'Account Name'), text('narration', 'Narration'), money('debit', 'Debit'), money('credit', 'Credit')],
    rows: await query(sql`
      select 'Voucher No: ' || v.voucher_no || ' | Date: ' || v.trx_date || ' | Type: ' || v.voucher_type || coalesce(' | ' || v.description, '') as voucher,
             a.code as "accountCode", a.name as "accountName", l.narration, l.debit, l.credit
      from voucher_lines l join vouchers v on v.id = l.voucher_id join acc_charts a on a.id = l.account_id
      where v.office_id in (${p.offices}) and v.trx_date between ${p.from} and ${p.to} ${type} ${one}
      order by v.trx_date, v.seq, v.id, l.line_no`),
    signatures: ['Prepared By', 'Accountant', 'Branch Manager'],
  });
};

const reconcile: ReportBuilder = async (s) => {
  const p = period(s);
  return table({
    serial: true,
    columns: [SL, date('trxDate', 'Date'), text('voucherNo', 'Voucher No'), text('office', 'Office'), text('toOffice', 'Reconcile Office'), text('purpose', 'Purpose'), money('amount', 'Amount'), text('status', 'Status')],
    rows: await query(sql`
      select v.trx_date as "trxDate", v.voucher_no as "voucherNo", o.code || ' - ' || o.name as office, ro.code || ' - ' || ro.name as "toOffice", v.recon_purpose_code as purpose,
             v.total_debit as amount, initcap(v.reconcile_status) as status
      from vouchers v join offices o on o.id = v.office_id left join offices ro on ro.id = v.reconcile_office_id
      where (v.office_id in (${p.offices}) or v.reconcile_office_id in (${p.offices})) and v.trx_date between ${p.from} and ${p.to}
        and (v.reconcile_status <> 'none' or v.recon_purpose_code is not null)
      order by v.trx_date, v.id`),
  });
};

// ---- ledgers ---------------------------------------------------------------------------------------------------
const ledger =
  (only: SQL, debitLabel: string, creditLabel: string): ReportBuilder =>
  async (s) => {
    const p = period(s);
    const rows = await query(sql`
      select a.code || ' - ' || a.name as account, v.trx_date as "trxDate", v.voucher_no as "voucherNo", coalesce(l.narration, v.description) as particulars, l.debit, l.credit, ob.opening,
             ob.opening + sum(l.debit - l.credit) over (partition by a.id order by v.trx_date, v.id, l.id) as balance
      from voucher_lines l join vouchers v on v.id = l.voucher_id join acc_charts a on a.id = l.account_id
      left join lateral (
        select coalesce(sum(l2.debit - l2.credit), 0) as opening from voucher_lines l2 join vouchers v2 on v2.id = l2.voucher_id
        where l2.account_id = a.id and v2.office_id in (${p.offices}) and v2.trx_date < ${p.from}) ob on true
      where v.office_id in (${p.offices}) and v.trx_date between ${p.from} and ${p.to} ${only} ${accountFilter(s)}
      order by a.code, v.trx_date, v.id, l.id`);
    const withOpening = rows.flatMap((row, index) => {
      const startsAccount = rows[index - 1]?.account !== row.account;
      return startsAccount ? [{ account: row.account, trxDate: addDays(p.from, -1), particulars: 'Opening Balance', debit: 0, credit: 0, balance: row.opening }, row] : [row];
    });
    return table({
      groupBy: 'account', groupTotalLabel: 'Total',
      columns: [date('trxDate', 'Date'), text('voucherNo', 'Voucher No'), text('particulars', 'Particulars'), money('debit', debitLabel), money('credit', creditLabel), money('balance', 'Balance', false)],
      rows: withOpening,
    });
  };

const cashPosition: ReportBuilder = async (s) => {
  const p = period(s);
  return table({
    serial: true, groupBy: 'office', groupTotalLabel: 'Office Total',
    columns: [SL, text('code', 'Account Code'), text('name', 'Account Name'), money('balance', 'Balance')],
    rows: await query(sql`
      select o.code || ' - ' || o.name as office, a.code, a.name, sum(l.debit - l.credit) as balance
      from voucher_lines l join vouchers v on v.id = l.voucher_id join acc_charts a on a.id = l.account_id join offices o on o.id = v.office_id
      where v.office_id in (${p.offices}) and v.trx_date <= ${p.to} and (a.is_cash or a.is_bank)
      group by o.code, o.name, a.code, a.name order by o.code, a.code`),
  });
};

// ---- statements ------------------------------------------------------------------------------------------------
interface Movement extends Row {
  code: string;
  name: string;
  root: string;
  opening: string;
  debit: string;
  credit: string;
}

/** Opening balance, period debit and period credit per reported account. */
const movements = (s: ReportScope, where: SQL = sql``): Promise<Movement[]> => {
  const p = period(s);
  return query(sql`
    select g.code, g.name, root.code as root, mv.opening, mv.debit, mv.credit
    from (
      select ${reportAccount(s)} as account_id,
             coalesce(sum(case when v.trx_date < ${p.from} then l.debit - l.credit else 0 end), 0) as opening,
             coalesce(sum(case when v.trx_date >= ${p.from} then l.debit else 0 end), 0) as debit,
             coalesce(sum(case when v.trx_date >= ${p.from} then l.credit else 0 end), 0) as credit
      from voucher_lines l join vouchers v on v.id = l.voucher_id join acc_charts a on a.id = l.account_id
      where v.office_id in (${p.offices}) and v.trx_date <= ${p.to} ${accountFilter(s)} ${where}
      group by 1) mv
    join acc_charts g on g.id = mv.account_id join acc_charts root on root.id = coalesce(g.first_id, g.id)
    order by g.code`) as Promise<Movement[]>;
};

const side = (value: ReturnType<typeof D>): { dr: string; cr: string } => ({ dr: m(value.gt(0) ? value : 0), cr: m(value.lt(0) ? value.abs() : 0) });

const trialBalance: ReportBuilder = async (s) => {
  const rows = (await movements(s)).map((r) => {
    const opening = side(D(r.opening));
    const closing = side(D(r.opening).plus(r.debit).minus(r.credit));
    return { code: r.code, name: r.name, openingDr: opening.dr, openingCr: opening.cr, debit: r.debit, credit: r.credit, closingDr: closing.dr, closingCr: closing.cr };
  });
  return table({
    columns: [
      text('code', 'Account Code'), text('name', 'Account Name'), band('opening', 'Opening Balance', [money('openingDr', 'Debit'), money('openingCr', 'Credit')]),
      band('period', 'During The Period', [money('debit', 'Debit'), money('credit', 'Credit')]), band('closing', 'Closing Balance', [money('closingDr', 'Debit'), money('closingCr', 'Credit')]),
    ],
    rows,
    totalLabel: 'Total',
  });
};

const AMOUNT_COLUMNS = [text('code', 'Account Code'), text('name', 'Particulars'), money('amount', 'Amount')];

const incomeExpenditure: ReportBuilder = async (s) => {
  const all = await movements(s, sql` and coalesce(v.source_module, '') <> ${YEAR_CLOSING}`);
  const rows = all
    .filter((r) => r.root === ROOT_INCOME || r.root === ROOT_EXPENDITURE)
    .map((r) => ({ section: r.root === ROOT_INCOME ? 'Income' : 'Expenditure', code: r.code, name: r.name, amount: r.root === ROOT_INCOME ? D(r.credit).minus(r.debit) : D(r.debit).minus(r.credit) }))
    .sort((a, b) => b.section.localeCompare(a.section));
  const surplus = rows.reduce((a, r) => (r.section === 'Income' ? a.plus(r.amount) : a.minus(r.amount)), D(0));
  const body = table({ groupBy: 'section', groupTotalLabel: 'Total', columns: AMOUNT_COLUMNS, rows: rows.map((r) => ({ ...r, amount: m(r.amount) })) });
  return { ...body, totals: { amount: m(surplus) }, totalLabel: 'Surplus / (Deficit)' };
};

const balanceSheet: ReportBuilder = async (s) => {
  const all = await movements({ ...s, params: { ...s.params, dateFrom: s.params.dateTo ?? s.businessDate } });
  const closing = (r: Movement) => D(r.opening).plus(r.debit).minus(r.credit);
  const assets = all.filter((r) => r.root === ROOT_ASSET).map((r) => ({ section: 'Property & Assets', code: r.code, name: r.name, amount: m(closing(r)) }));
  const liabilities = all.filter((r) => r.root === ROOT_LIABILITY).map((r) => ({ section: 'Capital & Liabilities', code: r.code, name: r.name, amount: m(closing(r).negated()) }));
  const surplus = all.filter((r) => r.root === ROOT_INCOME || r.root === ROOT_EXPENDITURE).reduce((a, r) => a.minus(closing(r)), D(0));
  const body = table({
    groupBy: 'section', groupTotalLabel: 'Total', columns: AMOUNT_COLUMNS,
    rows: [...assets, ...liabilities, { section: 'Capital & Liabilities', code: '', name: 'Surplus / (Deficit) of the period', amount: m(surplus) }],
  });
  return { ...body, totals: undefined, totalLabel: undefined };
};

const receivePayment: ReportBuilder = async (s) => {
  const p = period(s);
  const rows = await query(sql`
    select g.code, g.name, mv.receipt, mv.payment
    from (
      select ${reportAccount(s)} as account_id, sum(l.credit) as receipt, sum(l.debit) as payment
      from voucher_lines l join vouchers v on v.id = l.voucher_id join acc_charts a on a.id = l.account_id
      where v.office_id in (${p.offices}) and v.trx_date between ${p.from} and ${p.to} and v.voucher_type in ('CA', 'BA') and not (a.is_cash or a.is_bank)
      group by 1) mv
    join acc_charts g on g.id = mv.account_id order by g.code`);
  const [cash] = await query(sql`
    select coalesce(sum(case when v.trx_date < ${p.from} then l.debit - l.credit else 0 end), 0) as opening, coalesce(sum(l.debit - l.credit), 0) as closing
    from voucher_lines l join vouchers v on v.id = l.voucher_id join acc_charts a on a.id = l.account_id
    where v.office_id in (${p.offices}) and v.trx_date <= ${p.to} and (a.is_cash or a.is_bank)`);
  const section = (label: string, key: 'receipt' | 'payment'): Row[] => rows.filter((r) => D(r[key] as string).gt(0)).map((r) => ({ section: label, code: r.code, name: r.name, amount: r[key] }));
  const body = table({
    groupBy: 'section', groupTotalLabel: 'Total', columns: AMOUNT_COLUMNS,
    rows: [
      { section: 'Receipts', code: '', name: 'Opening Balance (Cash & Bank)', amount: cash?.opening ?? 0 }, ...section('Receipts', 'receipt'),
      ...section('Payments', 'payment'), { section: 'Payments', code: '', name: 'Closing Balance (Cash & Bank)', amount: cash?.closing ?? 0 },
    ],
  });
  return { ...body, totals: undefined, totalLabel: undefined };
};

// ---- budget, notes, targets ------------------------------------------------------------------------------------
const budget: ReportBuilder = async (s) => {
  const p = period(s);
  return table({
    serial: true,
    columns: [SL, text('code', 'Account Code'), text('name', 'Account Name'), money('budget', 'Budget'), money('actual', 'Actual'), money('variance', 'Variance')],
    rows: await query(sql`
      select a.code, a.name, sum(b.amount) as budget, coalesce(act.actual, 0) as actual, sum(b.amount) - coalesce(act.actual, 0) as variance
      from budgets b join acc_charts a on a.id = b.account_id
      left join lateral (
        select abs(sum(l.debit - l.credit)) as actual from voucher_lines l join vouchers v on v.id = l.voucher_id
        where l.account_id = a.id and v.office_id in (${p.offices}) and v.trx_date between ${p.from} and ${p.to}) act on true
      where b.office_id in (${p.offices}) and (b.budget_date is null or b.budget_date between ${p.from} and ${p.to})
      group by a.code, a.name, act.actual order by a.code`),
  });
};

const notes: ReportBuilder = async (s) => {
  const p = period(s);
  const note = s.params.noteId ? sql` and n.id = ${Number(s.params.noteId)}` : sql``;
  return table({
    groupBy: 'note', groupTotalLabel: 'Note Total',
    columns: [text('code', 'Account Code'), text('name', 'Account Name'), money('balance', 'Balance')],
    rows: await query(sql`
      select 'Note ' || n.note_no || ': ' || n.name as note, a.code, a.name,
        abs(coalesce((select sum(l.debit - l.credit) from voucher_lines l join vouchers v on v.id = l.voucher_id
          where l.account_id = a.id and v.office_id in (${p.offices}) and v.trx_date <= ${p.to}), 0)) as balance
      from acc_notes n join acc_charts a on a.note_id = n.id
      where n.org_id = ${s.ctx.orgId} ${note} order by n.note_no, a.code`),
  });
};

const targetAchievement: ReportBuilder = async (s) => {
  const p = period(s);
  const year = s.params.year ? sql` and extract(year from t.target_date) = ${Number(s.params.year)}` : sql``;
  const month = s.params.month ? sql` and extract(month from t.target_date) = ${Number(s.params.month)}` : sql``;
  return table({
    serial: true,
    columns: [SL, text('particular', 'Particular'), text('product', 'Product'), date('targetDate', 'Target Date'), money('targetCurrentYear', 'Target (Current Year)'), money('target', 'Target')],
    rows: await query(sql`
      select bp.name as particular, pr.code || ' - ' || pr.name as product, t.target_date as "targetDate", t.target_current_year as "targetCurrentYear", t.target
      from target_achievements t join budget_particulars bp on bp.id = t.particular_id left join products pr on pr.id = t.product_id
      where t.office_id in (${p.offices}) ${year} ${month} order by bp.name, t.target_date`),
  });
};

const withBody = (builder: ReportBuilder, patch: Partial<ReportBody>): ReportBuilder => async (s) => ({ ...(await builder(s)), ...patch });
const ACCOUNT_SIGNATURES = ['Accountant', 'Branch Manager'];
const generalLedger = ledger(sql``, 'Debit', 'Credit');
const cashBook = ledger(sql` and a.is_cash`, 'Receipt', 'Payment');
const bankBook = ledger(sql` and a.is_bank`, 'Deposit', 'Withdrawal');

export const ACCOUNTING_REPORTS: Record<string, ReportBuilder> = {
  'acc-vouchers': vouchersReport,
  'acc-reconcile': reconcile,
  'acc-general-ledger': generalLedger,
  'acc-cash-book': withBody(cashBook, { signatures: ACCOUNT_SIGNATURES }),
  'acc-cash-at-bank': bankBook,
  'acc-clean-cash': cashPosition,
  'acc-trial-balance': trialBalance,
  'acc-trial-balance-office': trialBalance,
  'acc-trial-balance-admin': trialBalance,
  'acc-code-trial-balance': trialBalance,
  'acc-income-expenditure': incomeExpenditure,
  'acc-income-expenditure-office': incomeExpenditure,
  'pomis-4-income-expenditure': incomeExpenditure,
  'acc-balance-sheet': balanceSheet,
  'acc-balance-sheet-office': balanceSheet,
  'acc-statement-of-affairs': balanceSheet,
  'acc-closing-affairs': balanceSheet,
  'pomis-5-balance-sheet': balanceSheet,
  'acc-receive-payment': receivePayment,
  'acc-receive-payment-office': receivePayment,
  'acc-receive-payment-admin': receivePayment,
  'pomis-6-receive-payment': receivePayment,
  'acc-budget': budget,
  'acc-notes': notes,
  'acc-target-achievement': targetAchievement,
};
