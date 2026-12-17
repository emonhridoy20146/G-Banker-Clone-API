import { sql, type SQL } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../db/client.js';
import { lastClosedDay, openDay } from '../lib/businessDay.js';
import { ctxOf } from '../lib/context.js';
import { monthStart, today, yearOf } from '../lib/dates.js';
import { D, m } from '../lib/money.js';
import { rowsOf, type Row } from './finance/shared.js';
import { fiscalYear, LLP_CLASSES } from './process/routes.js';

const YEARS_SHOWN = 5;
const PERCENT = 100;
const MONEY_DECIMALS = 2;
/** A member without any transaction for this many days counts as dormant. */
const DORMANT_AFTER_DAYS = 90;

export const dashboardRouter = Router();

const idList = (ids: number[]): SQL => sql.join(ids.map((id) => sql`${id}`), sql`, `);
const first = async (query: SQL): Promise<Row> => rowsOf(await db.execute(query))[0] ?? {};
const money = (v: unknown): string => m((v ?? 0) as string);
const count = (v: unknown): number => Number(v ?? 0);
const percentOf = (part: number, whole: number): number => (whole ? Math.round((part * PERCENT * PERCENT) / whole) / PERCENT : 0);

dashboardRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const offices = idList(ctx.officeIds);
  const day = (await openDay(db, ctx.officeId)) ?? (await lastClosedDay(ctx.officeId));
  const date = day?.businessDate ?? today();
  const fy = await fiscalYear(ctx.orgId, date);
  const month = monthStart(date);

  const repayment = await first(sql`
    select
      (select coalesce(sum(s.principal_due - s.principal_paid + s.sc_due - s.sc_paid), 0) from loan_schedules s join loans l on l.id = s.loan_id
        where l.office_id in (${offices}) and l.status = 'disbursed' and s.due_date <= ${date}) as due_now,
      (select coalesce(sum(s.principal_due - s.principal_paid + s.sc_due - s.sc_paid), 0) from loan_schedules s join loans l on l.id = s.loan_id
        where l.office_id in (${offices}) and l.status = 'disbursed' and s.due_date < ${date}) as overdue,
      (select coalesce(sum(t.principal + t.service_charge), 0) from loan_transactions t
        where t.office_id in (${offices}) and t.business_date = ${date} and t.kind in ('collection', 'special_collection')) as collected`);

  const profit = await first(sql`
    select coalesce(sum(case when root.code = '3' then l.credit - l.debit else 0 end), 0) as income,
           coalesce(sum(case when root.code = '4' then l.debit - l.credit else 0 end), 0) as expenditure
    from voucher_lines l join vouchers v on v.id = l.voucher_id join acc_charts a on a.id = l.account_id
    join acc_charts root on root.id = coalesce(a.first_id, a.id)
    where v.office_id in (${offices}) and v.trx_date between ${fy.start} and ${date} and coalesce(v.source_module, '') <> 'period:year-closing'`);

  const people = await first(sql`
    select
      (select count(*) from members where office_id in (${offices}) and status = 'active') as active_members,
      (select count(*) from members where office_id in (${offices}) and approval_date between ${month} and ${date}) as admission,
      (select count(*) from members where office_id in (${offices}) and release_date between ${month} and ${date}) as dropout,
      (select count(distinct member_id) from loans where office_id in (${offices}) and status = 'disbursed') as borrowers,
      (select coalesce(sum(principal), 0) from loan_transactions where office_id in (${offices}) and business_date between ${month} and ${date}
        and kind in ('disbursement', 'partial_disbursement')) as disbursed,
      (select count(*) from members mb where mb.office_id in (${offices}) and mb.status = 'active'
        and not exists (select 1 from loan_transactions t where t.member_id = mb.id and t.business_date > ${date}::date - ${DORMANT_AFTER_DAYS}::int)
        and not exists (select 1 from savings_transactions t where t.member_id = mb.id and t.business_date > ${date}::date - ${DORMANT_AFTER_DAYS}::int)) as dormant,
      (select count(*) from centers where office_id in (${offices}) and status = 'active') as centers,
      (select coalesce(sum(principal_amount - principal_paid), 0) from loans where office_id in (${offices}) and status = 'disbursed') as outstanding,
      (select coalesce(sum(balance), 0) from savings_accounts where office_id in (${offices}) and status = 'active') as savings`);

  const firstYear = yearOf(date) - YEARS_SHOWN + 1;
  const yearly = rowsOf(await db.execute(sql`
    select y.year::int as year,
      (select coalesce(sum(t.principal), 0) from loan_transactions t where t.office_id in (${offices}) and extract(year from t.business_date) = y.year
        and t.kind in ('disbursement', 'partial_disbursement')) as disbursement,
      (select coalesce(sum(t.principal), 0) from loan_transactions t where t.office_id in (${offices}) and extract(year from t.business_date) = y.year
        and t.kind in ('collection', 'special_collection', 'rebate', 'transfer_settlement')) as loan_repaid,
      (select coalesce(sum(t.principal), 0) from loan_transactions t where t.office_id in (${offices}) and extract(year from t.business_date) = y.year
        and t.kind = 'write_off') as bad_loan,
      (select coalesce(sum(s.principal_due - s.principal_paid), 0) from loan_schedules s join loans l on l.id = s.loan_id
        where l.office_id in (${offices}) and l.status = 'disbursed' and s.due_date < ${date} and extract(year from s.due_date) = y.year) as over_due,
      (select coalesce(sum(t.deposit + t.interest - t.withdrawal - t.penalty), 0) from savings_transactions t
        where t.office_id in (${offices}) and extract(year from t.business_date) = y.year) as savings
    from generate_series(${firstYear}::int, ${yearOf(date)}::int) as y(year) order by y.year`));

  const overdueRows = rowsOf(await db.execute(sql`
    select l.member_id,
           coalesce(${date}::date - (select min(s.due_date) from loan_schedules s where s.loan_id = l.id and s.due_date < ${date}::date
             and (s.principal_paid < s.principal_due or s.sc_paid < s.sc_due)), 0) as overdue_days
    from loans l where l.office_id in (${offices}) and l.status = 'disbursed'`));
  const overdueClassification = LLP_CLASSES.map((cls, index) => {
    const previousMax = index ? (LLP_CLASSES[index - 1]?.maxDays ?? 0) : -1;
    const inClass = overdueRows.filter((r) => Number(r.overdue_days) > previousMax && Number(r.overdue_days) <= cls.maxDays);
    return { sl: index + 1, range: cls.label, borrowers: new Set(inClass.map((r) => r.member_id)).size };
  });

  const activeMembers = count(people.active_members);
  const borrowers = count(people.borrowers);
  const dueNow = D(money(repayment.due_now)).plus(money(repayment.collected));
  const recoveryRate = dueNow.gt(0) ? D(money(repayment.collected)).times(PERCENT).div(dueNow).toDecimalPlaces(MONEY_DECIMALS).toFixed(MONEY_DECIMALS) : '0.00';
  const facts: Array<[string, string]> = [
    ['TotalCenter', String(count(people.centers))],
    ['TotalMember', String(activeMembers)],
    ['TotalBorrower', String(borrowers)],
    ['LoanOutstanding', money(people.outstanding)],
    ['SavingsBalance', money(people.savings)],
    ['OverdueAmount', money(repayment.overdue)],
    ['RecoveryRate', `${recoveryRate}%`],
  ];

  res.json({
    data: {
      asOf: date,
      repayment: { recoverable: m(dueNow), collections: money(repayment.collected), overdue: money(repayment.overdue) },
      profitLoss: { income: money(profit.income), expenditure: money(profit.expenditure), profitLoss: m(D(money(profit.income)).minus(money(profit.expenditure))) },
      progress: { admission: count(people.admission), disburse: money(people.disbursed), dropout: count(people.dropout) },
      members: { activeMembers, borrowers, waitingForLoan: Math.max(0, activeMembers - borrowers) },
      yearly: yearly.map((y) => ({ year: Number(y.year), disbursement: money(y.disbursement), loanRepaid: money(y.loan_repaid), badLoan: money(y.bad_loan), overDue: money(y.over_due), savings: money(y.savings) })),
      ratio: { borrowers: percentOf(borrowers, activeMembers), dormantMembers: percentOf(count(people.dormant), activeMembers) },
      overdueClassification,
      repaymentClassification: facts.map(([title, value], index) => ({ sl: index + 1, title, value })),
    },
  });
});
