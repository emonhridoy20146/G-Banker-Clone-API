/**
 * Default layouts for the reports that the reference only names. Each one is a reasonable MIS layout built from
 * the same data as the detailed reports; the README lists them so they can be replaced once real layouts exist.
 */
import { sql, type SQL } from 'drizzle-orm';
import { addDays, addMonths, monthEnd, monthStart, yearOf } from '../../lib/dates.js';
import { fiscalYear, LLP_CLASSES } from '../process/routes.js';
import { ACCOUNTING_REPORTS } from './accounting.js';
import { band, date, idList, money, num, optional, query, SL, table, text, type Column, type ReportBuilder, type ReportScope, type Row } from './engine.js';
import { OPERATIONAL_REPORTS } from './operational.js';

const PERCENT = 100;
const MONTHS_PER_QUARTER = 3;
const MONTHS_PER_HALF = 6;
const DAYS_PER_WEEK = 7;
const DAYS_PER_YEAR = 365;
const MONTHS_PER_YEAR = 12;
const HALF_YEAR_DAYS = 182;
const TWO_YEARS_DAYS = 730;
const JANUARY = 1;
const JULY = 7;
const FULL_SCORE = 100;
const DISBURSE_AGE_BANDS = [
  { key: 'age0', label: 'Up to 6 months', maxDays: HALF_YEAR_DAYS },
  { key: 'age1', label: '6 to 12 months', maxDays: DAYS_PER_YEAR },
  { key: 'age2', label: '1 to 2 years', maxDays: TWO_YEARS_DAYS },
  { key: 'age3', label: 'Over 2 years', maxDays: Number.MAX_SAFE_INTEGER },
] as const;
const QUARTER_START_MONTH: Readonly<Record<string, number>> = Object.fromEntries(['Q1', 'Q2', 'Q3', 'Q4'].map((q, index) => [q, index * MONTHS_PER_QUARTER + 1]));
const HALF_START_MONTH: Readonly<Record<string, number>> = { 'January-June': JANUARY, 'July-December': JULY };
const DISBURSAL_KINDS = sql`('disbursement', 'partial_disbursement', 'transfer_in')`;
const NON_RECOVERY_KINDS = sql`('disbursement', 'partial_disbursement', 'transfer_in', 'transfer_out', 'write_off')`;

// ---- period --------------------------------------------------------------------------------------------------
interface Period {
  from: string;
  to: string;
}

const monthsFrom = (year: number, firstMonth: number, months: number): Period => {
  const from = addMonths(`${year}-01-01`, firstMonth - 1);
  return { from, to: monthEnd(addMonths(from, months - 1)) };
};

/** Week N of the business date's year: day 1 is 1 January, each week is seven days long. */
const weekPeriod = (year: number, week: number): Period => {
  const from = addDays(`${year}-01-01`, (week - 1) * DAYS_PER_WEEK);
  return { from, to: addDays(from, DAYS_PER_WEEK - 1) };
};

/**
 * The reporting period from whichever picker the form has: date range, year + month / quarter / half year, week,
 * or a single date (then the month up to that date).
 */
const periodOf = (s: ReportScope): Period => {
  const p = s.params;
  const year = p.year ? Number(p.year) : yearOf(s.businessDate);
  const fromPickers: (Period | undefined)[] = [
    p.dateFrom && p.dateTo ? { from: p.dateFrom, to: p.dateTo } : undefined,
    p.month ? monthsFrom(year, Number(p.month), 1) : undefined,
    p.quarter && QUARTER_START_MONTH[p.quarter] ? monthsFrom(year, QUARTER_START_MONTH[p.quarter] as number, MONTHS_PER_QUARTER) : undefined,
    p.halfYear && HALF_START_MONTH[p.halfYear] ? monthsFrom(year, HALF_START_MONTH[p.halfYear] as number, MONTHS_PER_HALF) : undefined,
    p.week ? weekPeriod(year, Number(p.week)) : undefined,
  ];
  const on = p.date ?? p.dateTo ?? s.businessDate;
  return fromPickers.find((x) => x !== undefined) ?? { from: monthStart(on), to: on };
};

/** Runs a builder with the period written into the usual `dateFrom` / `dateTo` / `date` parameters. */
const periodised =
  (builder: ReportBuilder): ReportBuilder =>
  async (s) => {
    const period = periodOf(s);
    const body = await builder({ ...s, params: { ...s.params, dateFrom: period.from, dateTo: period.to, date: period.to } });
    return { ...body, lines: [`Period: ${period.from} to ${period.to}`, ...(body.lines ?? [])] };
  };

/** Fiscal year to date, for the yearly closing statements. */
const fiscalToDate =
  (builder: ReportBuilder): ReportBuilder =>
  async (s) => {
    const on = s.params.date ?? s.businessDate;
    const year = await fiscalYear(s.ctx.orgId, on);
    return builder({ ...s, params: { ...s.params, dateFrom: year.start, dateTo: on } });
  };

// ---- grouping ------------------------------------------------------------------------------------------------
type Grouping = 'product' | 'mainProduct' | 'office' | 'investor';
const GROUP_SQL: Readonly<Record<Grouping, SQL>> = {
  product: sql`p.code || ' - ' || p.name`,
  mainProduct: sql`coalesce(p.main_product_code, p.code)`,
  office: sql`o.code || ' - ' || o.name`,
  investor: sql`coalesce(i.code || ' - ' || i.name, 'Own Fund')`,
};
const GROUP_LABEL: Readonly<Record<Grouping, string>> = { product: 'Product', mainProduct: 'Main Product', office: 'Branch', investor: 'Fund Source' };
const groupColumn = (g: Grouping): Column => text('grp', GROUP_LABEL[g]);

const centerFilter = (s: ReportScope, column: SQL): SQL => optional(column, s.params.centerId);

// ---- loan statement (POMIS-2 style) ----------------------------------------------------------------------------
const loanStatement =
  (g: Grouping): ReportBuilder =>
  async (s) => {
    const { from, to } = periodOf(s);
    return table({
      serial: true,
      columns: [
        SL, groupColumn(g), money('opening', 'Opening Outstanding'),
        band('disbursement', 'Disbursement', [num('disbursedLoans', 'No.', true), money('disbursed', 'Amount')]),
        band('recovery', 'Recovery', [money('recovered', 'Principal'), money('serviceCharge', 'Service Charge')]),
        money('writtenOff', 'Write Off'), money('closing', 'Closing Outstanding'), num('borrowers', 'Borrowers', true), money('overdue', 'Overdue'),
      ],
      rows: await query(sql`
        select ${GROUP_SQL[g]} as grp, sum(x.opening) as opening, count(*) filter (where x.disbursed > 0)::int as "disbursedLoans", sum(x.disbursed) as disbursed,
               sum(x.recovered) as recovered, sum(x.sc) as "serviceCharge", sum(x.written_off) as "writtenOff", sum(x.closing) as closing,
               count(distinct l.member_id) filter (where x.closing > 0)::int as borrowers, sum(coalesce(od.amount, 0)) filter (where x.closing > 0) as overdue
        from (
          select t.loan_id,
            coalesce(sum(case when t.business_date < ${from} then case when t.kind in ${DISBURSAL_KINDS} then t.principal else -t.principal end end), 0) as opening,
            coalesce(sum(t.principal) filter (where t.business_date >= ${from} and t.kind in ${DISBURSAL_KINDS}), 0) as disbursed,
            coalesce(sum(t.principal) filter (where t.business_date >= ${from} and t.kind not in ${NON_RECOVERY_KINDS}), 0) as recovered,
            coalesce(sum(t.service_charge) filter (where t.business_date >= ${from} and t.kind not in ${NON_RECOVERY_KINDS}), 0) as sc,
            coalesce(sum(t.principal) filter (where t.business_date >= ${from} and t.kind = 'write_off'), 0) as written_off,
            coalesce(sum(case when t.kind in ${DISBURSAL_KINDS} then t.principal else -t.principal end), 0) as closing
          from loan_transactions t where t.office_id in (${idList(s.officeIds)}) and t.business_date <= ${to} ${centerFilter(s, sql`t.center_id`)}
          group by t.loan_id) x
        join loans l on l.id = x.loan_id join products p on p.id = l.product_id join offices o on o.id = l.office_id left join investors i on i.id = l.investor_id
        left join lateral (select sum(sc.principal_due - sc.principal_paid) as amount from loan_schedules sc where sc.loan_id = l.id and sc.due_date <= ${to}) od on true
        group by 1 order by 1`),
    });
  };

// ---- savings statement (POMIS-1 style) -------------------------------------------------------------------------
const savingsStatement =
  (g: Exclude<Grouping, 'investor'>): ReportBuilder =>
  async (s) => {
    const { from, to } = periodOf(s);
    return table({
      serial: true,
      columns: [
        SL, groupColumn(g), money('opening', 'Opening Balance'), money('deposit', 'Deposit'), money('interest', 'Interest'), money('withdrawal', 'Withdrawal'), money('closing', 'Closing Balance'),
        num('accounts', 'Accounts', true), band('savers', 'Savers', [num('male', 'Male', true), num('female', 'Female', true)]),
      ],
      rows: await query(sql`
        select ${GROUP_SQL[g]} as grp, sum(x.opening) as opening, sum(x.deposit) as deposit, sum(x.interest) as interest, sum(x.withdrawal) as withdrawal, sum(x.closing) as closing,
               count(*) filter (where x.closing > 0)::int as accounts,
               count(distinct mb.id) filter (where x.closing > 0 and mb.gender = 'M')::int as male, count(distinct mb.id) filter (where x.closing > 0 and mb.gender = 'F')::int as female
        from (
          select t.savings_account_id,
            coalesce(sum(t.deposit + t.interest - t.withdrawal - t.penalty) filter (where t.business_date < ${from}), 0) as opening,
            coalesce(sum(t.deposit) filter (where t.business_date >= ${from}), 0) as deposit,
            coalesce(sum(t.interest) filter (where t.business_date >= ${from}), 0) as interest,
            coalesce(sum(t.withdrawal + t.penalty) filter (where t.business_date >= ${from}), 0) as withdrawal,
            coalesce(sum(t.deposit + t.interest - t.withdrawal - t.penalty), 0) as closing
          from savings_transactions t where t.office_id in (${idList(s.officeIds)}) and t.business_date <= ${to} ${centerFilter(s, sql`t.center_id`)}
          group by t.savings_account_id) x
        join savings_accounts a on a.id = x.savings_account_id join products p on p.id = a.product_id join offices o on o.id = a.office_id join members mb on mb.id = a.member_id
        group by 1 order by 1`),
    });
  };

// ---- overdue ageing (POMIS-3 style) ----------------------------------------------------------------------------
interface AgeBand {
  key: string;
  label: string;
  maxDays: number;
}
const CLASS_BANDS: readonly AgeBand[] = LLP_CLASSES.map((c, index) => ({ key: `class${index}`, label: c.label, maxDays: c.maxDays }));
const RATE_OF_BAND: ReadonlyMap<string, number> = new Map(LLP_CLASSES.map((c, index) => [`class${index}`, c.rate]));

const bandOf = (bands: readonly AgeBand[], days: number): AgeBand => bands.find((b) => days <= b.maxDays) ?? (bands[bands.length - 1] as AgeBand);

/** Outstanding loans as of the date with their age in days, measured from the oldest unpaid instalment or from disbursement. */
const loanAges = (s: ReportScope, g: Grouping, on: string, fromDisbursement: boolean): Promise<Row[]> =>
  query(sql`
    select ${GROUP_SQL[g]} as grp, l.id, x.balance,
           ${fromDisbursement ? sql`${on}::date - l.disburse_date` : sql`coalesce(${on}::date - od.first_due, 0)`} as days
    from (
      select t.loan_id, sum(case when t.kind in ${DISBURSAL_KINDS} then t.principal else -t.principal end) as balance
      from loan_transactions t where t.office_id in (${idList(s.officeIds)}) and t.business_date <= ${on} group by t.loan_id) x
    join loans l on l.id = x.loan_id join products p on p.id = l.product_id join offices o on o.id = l.office_id left join investors i on i.id = l.investor_id
    left join lateral (select min(sc.due_date) as first_due from loan_schedules sc
                       where sc.loan_id = l.id and sc.due_date < ${on} and (sc.principal_paid < sc.principal_due or sc.sc_paid < sc.sc_due)) od on true
    where x.balance > 0 order by 1`);

const ageing =
  (g: Grouping, fromDisbursement: boolean): ReportBuilder =>
  async (s) => {
    const on = s.params.date ?? s.businessDate;
    const bands: readonly AgeBand[] = fromDisbursement ? DISBURSE_AGE_BANDS : CLASS_BANDS;
    const loans = await loanAges(s, g, on, fromDisbursement);
    const groups = [...new Set(loans.map((l) => String(l.grp)))];
    const rows = groups.map((grp) => {
      const mine = loans.filter((l) => String(l.grp) === grp);
      const byBand = Object.fromEntries(bands.map((b) => [b.key, mine.filter((l) => bandOf(bands, Number(l.days)).key === b.key).reduce((a, l) => a + Number(l.balance), 0)]));
      const provision = bands.reduce((a, b) => a + ((byBand[b.key] ?? 0) * (RATE_OF_BAND.get(b.key) ?? 0)) / PERCENT, 0);
      return { grp, loans: mine.length, outstanding: mine.reduce((a, l) => a + Number(l.balance), 0), ...byBand, provision };
    });
    const provisionColumn = fromDisbursement ? [] : [money('provision', 'Required Provision')];
    return table({
      serial: true,
      columns: [SL, groupColumn(g), num('loans', 'Loans', true), money('outstanding', 'Outstanding'), band('ageing', fromDisbursement ? 'Outstanding by Loan Age' : 'Outstanding by Overdue Age', bands.map((b) => money(b.key, b.label))), ...provisionColumn],
      rows,
    });
  };

// ---- branch MIS summary ----------------------------------------------------------------------------------------
const programSummary: ReportBuilder = async (s) => {
  const { from, to } = periodOf(s);
  return table({
    serial: true,
    columns: [
      SL, text('branch', 'Branch'), band('members', 'Active Members', [num('male', 'Male', true), num('female', 'Female', true)]), num('borrowers', 'Borrowers', true),
      money('disbursed', 'Disbursed'), money('recovered', 'Recovered'), money('outstanding', 'Loan Outstanding'), money('overdue', 'Overdue'), money('savings', 'Savings Balance'),
    ],
    rows: await query(sql`
      select o.code || ' - ' || o.name as branch,
        (select count(*)::int from members mb where mb.office_id = o.id and mb.status = 'active' and mb.gender = 'M' and mb.joining_date <= ${to}) as male,
        (select count(*)::int from members mb where mb.office_id = o.id and mb.status = 'active' and mb.gender = 'F' and mb.joining_date <= ${to}) as female,
        (select count(distinct l.member_id)::int from loans l where l.office_id = o.id and l.status = 'disbursed') as borrowers,
        (select coalesce(sum(t.principal), 0) from loan_transactions t where t.office_id = o.id and t.business_date between ${from} and ${to} and t.kind in ${DISBURSAL_KINDS}) as disbursed,
        (select coalesce(sum(t.principal), 0) from loan_transactions t where t.office_id = o.id and t.business_date between ${from} and ${to} and t.kind not in ${NON_RECOVERY_KINDS}) as recovered,
        (select coalesce(sum(case when t.kind in ${DISBURSAL_KINDS} then t.principal else -t.principal end), 0) from loan_transactions t where t.office_id = o.id and t.business_date <= ${to}) as outstanding,
        (select coalesce(sum(sc.principal_due - sc.principal_paid), 0) from loan_schedules sc join loans l on l.id = sc.loan_id where l.office_id = o.id and l.status = 'disbursed' and sc.due_date <= ${to}) as overdue,
        (select coalesce(sum(t.deposit + t.interest - t.withdrawal - t.penalty), 0) from savings_transactions t where t.office_id = o.id and t.business_date <= ${to}) as savings
      from offices o where o.id in (${idList(s.officeIds)}) and exists (select 1 from centers c where c.office_id = o.id)
      order by o.code`),
  });
};

// ---- member level ----------------------------------------------------------------------------------------------
const MEMBER = [text('memberCode', 'Member Code'), text('memberName', 'Member Name')];

const memberCollection: ReportBuilder = async (s) => {
  const { from, to } = periodOf(s);
  return table({
    serial: true, groupBy: 'samity', groupTotalLabel: 'Samity Total',
    columns: [
      SL, ...MEMBER, band('loan', 'Loan Collection', [money('principal', 'Principal'), money('serviceCharge', 'Service Charge')]), money('loanBalance', 'Loan Balance'),
      band('savings', 'Savings', [money('deposit', 'Deposit'), money('withdrawal', 'Withdrawal')]), money('savingsBalance', 'Savings Balance'),
    ],
    rows: await query(sql`
      select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName",
        coalesce(lo.principal, 0) as principal, coalesce(lo.sc, 0) as "serviceCharge", coalesce(lo.balance, 0) as "loanBalance",
        coalesce(sv.deposit, 0) as deposit, coalesce(sv.withdrawal, 0) as withdrawal, coalesce(sv.balance, 0) as "savingsBalance"
      from members mb join centers c on c.id = mb.center_id
      left join lateral (
        select sum(t.principal) filter (where t.business_date >= ${from} and t.kind not in ${NON_RECOVERY_KINDS}) as principal,
               sum(t.service_charge) filter (where t.business_date >= ${from} and t.kind not in ${NON_RECOVERY_KINDS}) as sc,
               sum(case when t.kind in ${DISBURSAL_KINDS} then t.principal else -t.principal end) as balance
        from loan_transactions t where t.member_id = mb.id and t.business_date <= ${to}) lo on true
      left join lateral (
        select sum(t.deposit) filter (where t.business_date >= ${from}) as deposit, sum(t.withdrawal) filter (where t.business_date >= ${from}) as withdrawal,
               sum(t.deposit + t.interest - t.withdrawal - t.penalty) as balance
        from savings_transactions t where t.member_id = mb.id and t.business_date <= ${to}) sv on true
      where mb.office_id in (${idList(s.officeIds)}) ${centerFilter(s, sql`mb.center_id`)} and mb.status = 'active'
      order by samity, mb.code`),
    signatures: ['Organizer', 'Accountant', 'Branch Manager'],
  });
};

const dualLoans: ReportBuilder = async (s) =>
  table({
    serial: true, groupBy: 'samity',
    columns: [SL, ...MEMBER, text('productCode', 'Product'), text('loanNo', 'Loan No'), date('disburseDate', 'Disburse Date'), money('principalAmount', 'Disburse Amount'), money('balance', 'Loan Balance')],
    rows: await query(sql`
      select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName", p.code as "productCode", l.loan_no as "loanNo", l.disburse_date as "disburseDate",
             l.principal_amount as "principalAmount", l.principal_amount - l.principal_paid as balance
      from loans l join members mb on mb.id = l.member_id join centers c on c.id = l.center_id join products p on p.id = l.product_id
      where l.office_id in (${idList(s.officeIds)}) ${centerFilter(s, sql`l.center_id`)} and l.status = 'disbursed'
        and (select count(*) from loans x where x.member_id = l.member_id and x.status = 'disbursed') > 1
      order by samity, mb.code, l.disburse_date`),
  });

/** Loans paid ahead of their schedule: paid so far is more than what fell due up to the date. */
const advanceAdjustment =
  (onlyThatDay: boolean): ReportBuilder =>
  async (s) => {
    const on = s.params.date ?? s.businessDate;
    const thatDay = onlyThatDay ? sql` and exists (select 1 from loan_transactions t where t.loan_id = l.id and t.business_date = ${on})` : sql``;
    return table({
      serial: true, groupBy: 'samity', groupTotalLabel: 'Samity Total',
      columns: [SL, ...MEMBER, text('productCode', 'Product'), text('loanNo', 'Loan No'), money('dueToDate', 'Due to Date'), money('paidToDate', 'Paid to Date'), money('advance', 'Advance')],
      rows: await query(sql`
        select * from (
          select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName", p.code as "productCode", l.loan_no as "loanNo",
            (select coalesce(sum(sc.principal_due + sc.sc_due), 0) from loan_schedules sc where sc.loan_id = l.id and sc.due_date <= ${on}) as "dueToDate",
            (select coalesce(sum(t.principal + t.service_charge), 0) from loan_transactions t where t.loan_id = l.id and t.business_date <= ${on} and t.kind not in ${NON_RECOVERY_KINDS}) as "paidToDate"
          from loans l join members mb on mb.id = l.member_id join centers c on c.id = l.center_id join products p on p.id = l.product_id
          where l.office_id in (${idList(s.officeIds)}) ${centerFilter(s, sql`l.center_id`)} and l.status = 'disbursed' ${thatDay}) x
        cross join lateral (select x."paidToDate" - x."dueToDate" as advance) a
        where a.advance > 0 order by samity, "memberCode"`),
    });
  };

/** Money recovered on written-off loans in the period. */
const postWriteOffHistory: ReportBuilder = async (s) => {
  const { from, to } = periodOf(s);
  return table({
    serial: true,
    columns: [SL, date('trxDate', 'Date'), ...MEMBER, text('loanNo', 'Loan No'), date('declareDate', 'Write Off Date'), money('writtenOff', 'Written Off', false), money('recovered', 'Recovered'), text('transType', 'Type')],
    rows: await query(sql`
      select t.business_date as "trxDate", mb.code as "memberCode", mb.name as "memberName", l.loan_no as "loanNo", w.declare_date as "declareDate",
             w.write_off_principal + w.write_off_interest as "writtenOff", t.total as recovered, initcap(t.trans_type) as "transType"
      from write_offs w join loans l on l.id = w.loan_id join members mb on mb.id = l.member_id
      join loan_transactions t on t.loan_id = l.id and t.kind = 'post_write_off_recovery'
      where w.office_id in (${idList(s.officeIds)}) and t.business_date between ${from} and ${to}
      order by t.business_date, mb.code`),
  });
};

/** Credit score of a member's loans: the share of instalments paid on or before their due date. */
const creditScore: ReportBuilder = async (s) => {
  const rows = await query(sql`
    select p.code as "productCode", l.loan_no as "loanNo", l.disburse_date as "disburseDate", l.principal_amount as "principalAmount", initcap(replace(l.status, '_', ' ')) as status,
      count(sc.id) filter (where sc.due_date <= ${s.businessDate})::int as due,
      count(sc.id) filter (where sc.due_date <= ${s.businessDate} and sc.paid_date is not null and sc.paid_date <= sc.due_date)::int as "onTime"
    from loans l join products p on p.id = l.product_id left join loan_schedules sc on sc.loan_id = l.id
    where l.office_id in (${idList(s.officeIds)}) and l.member_id = ${Number(s.params.memberId)} ${optional(sql`l.product_id`, s.params.productId)} and l.status in ('disbursed', 'paid_off', 'written_off')
    group by p.code, l.id order by l.disburse_date`);
  const scored: Row[] = rows.map((r) => ({ ...r, score: Number(r.due) ? Math.round((Number(r.onTime) * FULL_SCORE) / Number(r.due)) : FULL_SCORE }));
  const due = scored.reduce((a, r) => a + Number(r.due), 0);
  const onTime = scored.reduce((a, r) => a + Number(r.onTime), 0);
  const overall = due ? Math.round((onTime * FULL_SCORE) / due) : FULL_SCORE;
  return {
    ...table({
      serial: true,
      columns: [SL, text('productCode', 'Product'), text('loanNo', 'Loan No'), date('disburseDate', 'Disburse Date'), money('principalAmount', 'Disburse Amount'), text('status', 'Status'), num('due', 'Instalments Due', true), num('onTime', 'Paid on Time', true), num('score', 'Score')],
      rows: scored,
    }),
    lines: [`Overall credit score: ${overall} out of ${FULL_SCORE}`],
  };
};

const ratioAnalysis: ReportBuilder = async (s) => {
  const on = s.params.date ?? s.businessDate;
  const offices = idList(s.officeIds);
  const [r] = await query(sql`
    select
      (select coalesce(sum(case when t.kind in ${DISBURSAL_KINDS} then t.principal else -t.principal end), 0) from loan_transactions t where t.office_id in (${offices}) and t.business_date <= ${on}) as outstanding,
      (select coalesce(sum(sc.principal_due), 0) from loan_schedules sc join loans l on l.id = sc.loan_id where l.office_id in (${offices}) and sc.due_date <= ${on}) as due,
      (select coalesce(sum(sc.principal_paid), 0) from loan_schedules sc join loans l on l.id = sc.loan_id where l.office_id in (${offices}) and sc.due_date <= ${on}) as paid,
      (select coalesce(sum(l.principal_amount - l.principal_paid), 0) from loans l where l.office_id in (${offices}) and l.status = 'disbursed'
         and exists (select 1 from loan_schedules sc where sc.loan_id = l.id and sc.due_date < ${on} and sc.principal_paid < sc.principal_due)) as at_risk,
      (select coalesce(sum(t.deposit + t.interest - t.withdrawal - t.penalty), 0) from savings_transactions t where t.office_id in (${offices}) and t.business_date <= ${on}) as savings,
      (select count(distinct l.member_id)::int from loans l where l.office_id in (${offices}) and l.status = 'disbursed') as borrowers,
      (select count(*)::int from members mb where mb.office_id in (${offices}) and mb.status = 'active') as members,
      (select count(distinct c.employee_id)::int from centers c where c.office_id in (${offices}) and c.status = 'active' and c.employee_id is not null) as organizers`);
  const v = (key: string): number => Number(r?.[key] ?? 0);
  /** a ÷ b rounded to two decimals; percentages pass `a × 100`. */
  const ratio = (a: number, b: number): number => (b ? Math.round((a * PERCENT) / b) / PERCENT : 0);
  return table({
    serial: true,
    columns: [SL, text('ratio', 'Ratio'), text('formula', 'Formula'), num('value', 'Value')],
    rows: [
      { ratio: 'Cumulative Recovery Rate (%)', formula: 'Principal paid ÷ principal due to date × 100', value: ratio(v('paid') * PERCENT, v('due')) },
      { ratio: 'Portfolio at Risk (%)', formula: 'Outstanding of loans with overdue ÷ total outstanding × 100', value: ratio(v('at_risk') * PERCENT, v('outstanding')) },
      { ratio: 'Savings to Loan (%)', formula: 'Savings balance ÷ loan outstanding × 100', value: ratio(v('savings') * PERCENT, v('outstanding')) },
      { ratio: 'Borrowers to Members (%)', formula: 'Borrowers ÷ active members × 100', value: ratio(v('borrowers') * PERCENT, v('members')) },
      { ratio: 'Borrowers per Organizer', formula: 'Borrowers ÷ organizers', value: ratio(v('borrowers'), v('organizers')) },
      { ratio: 'Outstanding per Organizer', formula: 'Loan outstanding ÷ organizers', value: ratio(v('outstanding'), v('organizers')) },
      { ratio: 'Average Loan Outstanding', formula: 'Loan outstanding ÷ borrowers', value: ratio(v('outstanding'), v('borrowers')) },
    ],
  });
};

const loanClosingSummary: ReportBuilder = async (s) => {
  const { from, to } = periodOf(s);
  return table({
    serial: true,
    columns: [SL, text('product', 'Product'), band('paidOff', 'Paid Off', [num('paidOffLoans', 'Loans', true), money('paidOffAmount', 'Disbursed')]), band('writeOff', 'Written Off', [num('writeOffLoans', 'Loans', true), money('writeOffAmount', 'Amount')])],
    rows: await query(sql`
      select p.code || ' - ' || p.name as product,
        count(*) filter (where l.status = 'paid_off' and l.paid_off_date between ${from} and ${to})::int as "paidOffLoans",
        coalesce(sum(l.principal_amount) filter (where l.status = 'paid_off' and l.paid_off_date between ${from} and ${to}), 0) as "paidOffAmount",
        count(w.id) filter (where w.declare_date between ${from} and ${to})::int as "writeOffLoans",
        coalesce(sum(w.write_off_principal) filter (where w.declare_date between ${from} and ${to}), 0) as "writeOffAmount"
      from loans l join products p on p.id = l.product_id left join write_offs w on w.loan_id = l.id
      where l.office_id in (${idList(s.officeIds)}) group by p.code, p.name order by p.code`),
  });
};

/** Running balances kept on the accounts compared with the balances rebuilt from the transactions. */
const balanceCompare: ReportBuilder = async (s) => {
  const offices = idList(s.officeIds);
  return table({
    serial: true, groupBy: 'section',
    columns: [SL, ...MEMBER, text('account', 'Loan / Account No'), money('stored', 'Balance on Account', false), money('rebuilt', 'Balance from Transactions', false), money('difference', 'Difference')],
    rows: await query(sql`
      select * from (
        select 'Loans' as section, mb.code as "memberCode", mb.name as "memberName", l.loan_no as account, l.principal_amount - l.principal_paid as stored,
          (select coalesce(sum(case when t.kind in ${DISBURSAL_KINDS} then t.principal else -t.principal end), 0) from loan_transactions t where t.loan_id = l.id) as rebuilt
        from loans l join members mb on mb.id = l.member_id where l.office_id in (${offices}) and l.status = 'disbursed'
        union all
        select 'Savings', mb.code, mb.name, p.code || '-' || a.account_no, a.balance,
          (select coalesce(sum(t.deposit + t.interest - t.withdrawal - t.penalty), 0) from savings_transactions t where t.savings_account_id = a.id)
        from savings_accounts a join members mb on mb.id = a.member_id join products p on p.id = a.product_id where a.office_id in (${offices}) and a.status = 'active') x
      cross join lateral (select x.stored - x.rebuilt as difference) d
      order by section, "memberCode"`),
  });
};

/** Interest earned on savings since the last interest posting and not yet added to the accounts. */
const interestPayable =
  (byProduct: boolean): ReportBuilder =>
  async (s) => {
    const on = periodOf(s).to;
    const rows = await query(sql`
      select c.code || ' - ' || c.name as samity, p.code || ' - ' || p.name as product, mb.code as "memberCode", mb.name as "memberName", a.account_no as "accountNo",
             a.balance, coalesce(a.interest_rate, p.sc_rate, 0) as rate,
             ${on}::date - greatest(a.opening_date, coalesce((select max(t.business_date) from savings_transactions t where t.savings_account_id = a.id and t.interest > 0), a.opening_date)) as days
      from savings_accounts a join members mb on mb.id = a.member_id join centers c on c.id = a.center_id join products p on p.id = a.product_id
      where a.office_id in (${idList(s.officeIds)}) ${centerFilter(s, sql`a.center_id`)} and a.status = 'active' and a.balance > 0
      order by ${byProduct ? sql`p.code` : sql`samity`}, mb.code`);
    const withInterest: Row[] = rows.map((r) => ({ ...r, interest: (Number(r.balance) * Number(r.rate) * Number(r.days)) / (PERCENT * DAYS_PER_YEAR) }));
    if (!byProduct) {
      return table({
        serial: true, groupBy: 'samity', groupTotalLabel: 'Samity Total',
        columns: [SL, ...MEMBER, text('product', 'Product'), num('accountNo', 'Account No'), money('balance', 'Balance'), num('rate', 'Rate (%)'), num('days', 'Days'), money('interest', 'Interest Payable')],
        rows: withInterest,
      });
    }
    const products = [...new Set(withInterest.map((r) => String(r.product)))];
    return table({
      serial: true,
      columns: [SL, text('product', 'Product'), num('accounts', 'Accounts', true), money('balance', 'Balance'), money('monthlyInterest', 'Interest for the Month'), money('interest', 'Interest Payable to Date')],
      rows: products.map((product) => {
        const mine = withInterest.filter((r) => String(r.product) === product);
        return {
          product, accounts: mine.length, balance: mine.reduce((a, r) => a + Number(r.balance), 0),
          monthlyInterest: mine.reduce((a, r) => a + (Number(r.balance) * Number(r.rate)) / (PERCENT * MONTHS_PER_YEAR), 0), interest: mine.reduce((a, r) => a + Number(r.interest), 0),
        };
      }),
    });
  };

const termDepositStaffWise: ReportBuilder = async (s) => {
  const { from, to } = periodOf(s);
  return table({
    serial: true, groupBy: 'staff', groupTotalLabel: 'Staff Total',
    columns: [SL, ...MEMBER, text('product', 'Product'), num('accountNo', 'Account No'), date('openingDate', 'Opening Date'), money('installment', 'Installment'), date('maturedDate', 'Maturity Date'), money('balance', 'Balance')],
    rows: await query(sql`
      select coalesce(e.code || ' - ' || e.name, 'No staff') as staff, mb.code as "memberCode", mb.name as "memberName", p.code as product, a.account_no as "accountNo",
             a.opening_date as "openingDate", a.savings_installment as installment, a.matured_date as "maturedDate", a.balance
      from savings_accounts a join members mb on mb.id = a.member_id join products p on p.id = a.product_id left join employees e on e.id = a.ref_employee_id
      where a.office_id in (${idList(s.officeIds)}) ${optional(sql`a.ref_employee_id`, s.params.employeeId)} and a.opening_date between ${from} and ${to}
      order by staff, a.opening_date, mb.code`),
  });
};

/** Service charge earned per product in the period, optionally only for products at one rate. */
const productInterest: ReportBuilder = async (s) => {
  const { from, to } = periodOf(s);
  const rate = Number(s.params.interestRate ?? 0) ? sql` and p.sc_rate = ${Number(s.params.interestRate)}` : sql``;
  return table({
    serial: true,
    columns: [SL, text('product', 'Product'), num('rate', 'Rate (%)'), money('disbursed', 'Disbursed'), money('serviceCharge', 'Service Charge Earned'), money('outstanding', 'Outstanding')],
    rows: await query(sql`
      select p.code || ' - ' || p.name as product, p.sc_rate as rate,
        coalesce(sum(t.principal) filter (where t.business_date >= ${from} and t.kind in ${DISBURSAL_KINDS}), 0) as disbursed,
        coalesce(sum(t.service_charge) filter (where t.business_date >= ${from}), 0) as "serviceCharge",
        coalesce(sum(case when t.kind in ${DISBURSAL_KINDS} then t.principal else -t.principal end), 0) as outstanding
      from loan_transactions t join loans l on l.id = t.loan_id join products p on p.id = l.product_id
      where t.office_id in (${idList(s.officeIds)}) and t.business_date <= ${to} ${rate}
      group by p.code, p.name, p.sc_rate order by p.code`),
  });
};

const OPS = OPERATIONAL_REPORTS;
const ACC = ACCOUNTING_REPORTS;
const reuse = (map: Record<string, ReportBuilder>, slug: string): ReportBuilder => {
  const builder = map[slug];
  if (!builder) throw new Error(`Report ${slug} is missing`);
  return builder;
};

/** Default layouts, keyed by report slug. Every entry is listed in the README so it can be replaced by a real layout. */
export const DEFAULT_REPORTS: Record<string, ReportBuilder> = {
  'advance-adjustment-list-previous': advanceAdjustment(false),
  'advance-adjustment-list-daily': advanceAdjustment(true),
  'monthly-savings-dps-info-accnowise': reuse(OPS, 'saving-balance'),
  'monthly-savings-dps-info': periodised(savingsStatement('product')),
  'ratio-analysis-report': ratioAnalysis,
  'credit-score': creditScore,
  fowisechangesreport: reuse(OPS, 'correction-entry-list'),
  changesreport: reuse(OPS, 'correction-entry-list'),
  programmisreport: periodised(programSummary),
  officewiseprogrammisreport: periodised(programSummary),
  'post-writeoff-history': postWriteOffHistory,
  'balance-comparative': balanceCompare,
  'monthly-statistical-report': periodised(programSummary),
  'monthly-project-statement': periodised(loanStatement('product')),
  'members-savings-interest-payable': interestPayable(false),
  'balance-compare-with-passbook-pomis': balanceCompare,
  'month-wise-savings-interest-payable': periodised(interestPayable(true)),
  'balance-compare-flat': balanceCompare,
  'loan-closing-summary': periodised(loanClosingSummary),
  'monthly-saving-collection-sheet': reuse(OPS, 'loan-and-savings-collection-sheet'),
  'yearly-saving-closing': fiscalToDate(periodised(savingsStatement('product'))),
  'loan-and-savings-coll-statement-borrower-wise': memberCollection,
  'monthly-collection-sheet-fortnightly': reuse(OPS, 'loan-and-savings-collection-sheet'),
  'dual-loan-information': dualLoans,
  'loan-and-savings-collection-sheet-withcollection': reuse(OPS, 'loan-and-savings-collection-sheet'),
  'pomis-1-savings-statement': periodised(savingsStatement('product')),
  'pomis-2-loan-statements': periodised(loanStatement('product')),
  'pomis-2-loan-statements-br': periodised(loanStatement('office')),
  'pomis-2-loan-statements-only-main-product': periodised(loanStatement('mainProduct')),
  'pomis-2-pksknonpksf': periodised(loanStatement('investor')),
  'pomis-1-pksknonpksf': periodised(savingsStatement('product')),
  'pomis-3-pksknonpksf': ageing('investor', false),
  'provision-consolidate': ageing('office', false),
  'pomis-3-overdueageing': ageing('product', false),
  'pomis-3-overdueageing-overduetype': ageing('mainProduct', false),
  'staff-profile-consolidate': reuse(OPS, 'staff-profile-report'),
  'pomis-5a-note-and-writeoff': reuse(OPS, 'writeoff-list'),
  'quarterly-supplimentary-report-01': periodised(loanStatement('product')),
  'quarterly-supplimentary-report-02': periodised(savingsStatement('product')),
  'quarterly-supplimentary-report-03': ageing('product', false),
  'head-ofice-consoledation-process': periodised(programSummary),
  'fund-management': periodised(loanStatement('investor')),
  'pomis3-employment-report': reuse(OPS, 'working-log'),
  'mra-report': periodised(programSummary),
  'mra-reports-new': periodised(programSummary),
  'half-yearly-savings-statement-mra-mis-3a': periodised(savingsStatement('product')),
  'mramis3b-report': periodised(savingsStatement('office')),
  'half-yearly-savings-statement-mra-mis-3b': periodised(savingsStatement('office')),
  'half-yearly-loan-statement-mra-mis-4a': periodised(loanStatement('product')),
  'half-yearly-loan-statement-mra-mis-4b': periodised(loanStatement('office')),
  'mracdb-03-report': periodised(programSummary),
  'branch-wise-loan-information-con': periodised(loanStatement('office')),
  'overdue-ageing-disburse-date': ageing('product', true),
  'pomis-3-overdueageing-dsk': ageing('product', false),
  'pomis-target-achivement': reuse(ACC, 'acc-target-achievement'),
  'pomis-3-overdueageingoverduetype': ageing('mainProduct', false),
  'quarterly-supplymentary-report-01': periodised(loanStatement('product')),
  'quarterly-supplymentary-report-02': periodised(savingsStatement('product')),
  'quarterly-supplymentary-report-03': ageing('product', false),
  'weekly-monitoring-report': periodised(memberCollection),
  'pomis1hq-consolidate-report': periodised(savingsStatement('office')),
  'pomis2hq-consolidate-report': periodised(loanStatement('office')),
  'notes-to-balance-sheet-dmf-poims-5a-1-and-2': reuse(ACC, 'acc-notes'),
  'notes-to-balance-sheet-loan-pomis-5a-4': periodised(loanStatement('product')),
  pomis5a: reuse(ACC, 'acc-notes'),
  'term-deposit-staff-wise': termDepositStaffWise,
  'loan-and-savings-coll-report-borrower-wise': memberCollection,
  'acc-weekly-cash-flow': periodised(reuse(ACC, 'acc-receive-payment')),
  'acc-product-interest': periodised(productInterest),
};
