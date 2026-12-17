import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db, type Tx } from '../../db/client.js';
import {
  accCharts, businessDays, holidays, offices, organizations, periodClosings, processRuns, productAccountMap, savingsInterestCalcs, settings, vouchers,
} from '../../db/schema/index.js';
import { lastClosedDay, markDayDirty, openDay, requireOpenDay, type BusinessDay } from '../../lib/businessDay.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { addDays, monthEnd, monthOf, monthStart, weekday, weekdayName, yearOf } from '../../lib/dates.js';
import { forbidden, notFound, rule } from '../../lib/errors.js';
import { eachSeries } from '../../lib/async.js';
import { D, m, type Decimal } from '../../lib/money.js';
import { zDate, zId, zOptDate, zOptId } from '../../lib/zod.js';
import { requirePage } from '../../middleware/auth.js';
import { repostClosedDate } from '../accounts/routes.js';
import { createVoucher } from '../accounts/vouchers.service.js';
import { applySavings } from '../finance/savings.service.js';
import { generateAutoVouchers } from './autoVouchers.js';

type Raw = Record<string, unknown>;
const rowsOf = (result: unknown): Raw[] => (result as { rows: Raw[] }).rows;
const DONE = 'Process completed successfully';
const MAX_MESSAGE_LENGTH = 500;
const RECENT_RUNS = 10;
const HTTP_NO_CONTENT = 204;
const MONTHS_IN_YEAR = 12;
const DEFAULT_FISCAL_START_MONTH = 7;
const LAST_MONTH_OF_FIRST_HALF = 6;
const PERCENT = 100;
const MONTH_END_WINDOW_DAYS = 7;
const MONTH_DIGITS = 2;
const pad2 = (n: number): string => String(n).padStart(MONTH_DIGITS, '0');

export const processRouter = Router();

/** Office the process runs for: the session office, or one below it when `officeId` is sent. */
function targetOffice(ctx: Ctx, officeId?: number | null): number {
  if (!officeId) return ctx.officeId;
  if (!ctx.officeIds.includes(officeId)) throw forbidden('This office is outside your working area');
  return officeId;
}

/** Runs one process in a transaction and records the run (also when it fails). */
interface ProcessResult {
  date?: string | null;
  message?: string;
  details: Raw;
}
async function run(req: Request, res: Response, slug: string, officeId: number, params: Raw, work: (tx: Tx) => Promise<ProcessResult>): Promise<void> {
  const ctx = ctxOf(req);
  const startedAt = new Date();
  try {
    const out = await db.transaction(work);
    await db.insert(processRuns).values({ orgId: ctx.orgId, officeId, slug, businessDate: out.date ?? null, params, status: 'success', message: out.message ?? DONE, startedAt, finishedAt: new Date(), runBy: ctx.userId });
    res.json({ data: { status: 'success', message: out.message ?? DONE, details: out.details } });
  } catch (err) {
    await db
      .insert(processRuns)
      .values({ orgId: ctx.orgId, officeId, slug, params, status: 'failed', message: err instanceof Error ? err.message.slice(0, MAX_MESSAGE_LENGTH) : 'Failed', startedAt, finishedAt: new Date(), runBy: ctx.userId })
      .catch(() => undefined);
    throw err;
  }
}

const latestClosing = async (tx: Tx | typeof db, officeId: number, kind: string): Promise<string | null> => {
  const [row] = await tx.select({ d: sql<string | null>`max(${periodClosings.periodEnd})` }).from(periodClosings).where(and(eq(periodClosings.officeId, officeId), eq(periodClosings.kind, kind)));
  return row?.d ?? null;
};

/** Financial year of a date. The first month is set on the organisation (default July). */
async function fiscalYear(orgId: number, date: string): Promise<{ start: string; end: string; label: string }> {
  const [org] = await db.select({ first: organizations.fiscalYearStartMonth }).from(organizations).where(eq(organizations.id, orgId));
  const first = Math.min(MONTHS_IN_YEAR, Math.max(1, org?.first ?? DEFAULT_FISCAL_START_MONTH));
  const startYear = monthOf(date) >= first ? yearOf(date) : yearOf(date) - 1;
  const start = `${startYear}-${pad2(first)}-01`;
  const end = addDays(`${startYear + 1}-${pad2(first)}-01`, -1);
  return { start, end, label: first === 1 ? String(startYear) : `${startYear}-${startYear + 1}` };
}

// ---- Status -------------------------------------------------------------------------------------------------
processRouter.get('/status', async (req, res) => {
  const ctx = ctxOf(req);
  const officeId = targetOffice(ctx, req.query.officeId ? Number(req.query.officeId) : null);
  const [office] = await db.select({ id: offices.id, code: offices.code, name: offices.name }).from(offices).where(eq(offices.id, officeId));
  const day = await openDay(db, officeId);
  const last = await lastClosedDay(officeId);
  const lastRuns = await db.select().from(processRuns).where(eq(processRuns.officeId, officeId)).orderBy(desc(processRuns.startedAt)).limit(RECENT_RUNS);
  res.json({
    data: {
      office,
      transactionDate: day?.businessDate ?? null,
      lastDayEnd: last?.businessDate ?? null,
      nextDate: !day && last ? addDays(last.businessDate, 1) : null,
      status: day ? 'open' : 'closed',
      steps: { dayStarted: !!day, autoVouchersGenerated: !!day?.autoVouchersAt, ledgerPosted: !!day?.ledgerPostedAt, dayEnded: !day && !!last },
      lastMonthClosing: await latestClosing(db, officeId, 'month'),
      lastYearClosing: await latestClosing(db, officeId, 'year'),
      lastRuns,
    },
  });
});

// ---- Start work process -----------------------------------------------------------------------------------
processRouter.post('/day-start', requirePage('process.start-work-process'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ officeId: zOptId.optional(), businessDate: zDate }).parse(req.body);
  const officeId = targetOffice(ctx, body.officeId);
  await run(req, res, 'day-start', officeId, body, async (tx) => {
    await tx.execute(sql`select id from offices where id = ${officeId} for update`);
    const open = await openDay(tx, officeId);
    if (open) throw rule('DAY_ALREADY_OPEN', `Work day ${open.businessDate} is still running. Complete it first.`);
    const last = await lastClosedDay(officeId, tx);
    if (last && body.businessDate <= last.businessDate) throw rule('PREVIOUS_DAY_OPEN', `Day ${last.businessDate} is already completed. The next work day must be after it.`);
    const closedMonth = await latestClosing(tx, officeId, 'month');
    if (closedMonth && body.businessDate <= closedMonth) throw rule('PERIOD_CLOSED', `The month up to ${closedMonth} is closed`);
    const [holiday] = await tx
      .select()
      .from(holidays)
      .where(and(eq(holidays.orgId, ctx.orgId), eq(holidays.holidayDate, body.businessDate), or(isNull(holidays.officeId), eq(holidays.officeId, officeId))));
    const [weekly] = await tx.select().from(settings).where(and(eq(settings.orgId, ctx.orgId), eq(settings.key, 'holiday.weekly')));
    const weeklyOff: unknown[] = Array.isArray(weekly?.value) ? weekly.value : [];
    if (weeklyOff.includes(weekday(body.businessDate))) throw rule('HOLIDAY', `${body.businessDate} (${weekdayName(body.businessDate)}) is a weekly holiday`);
    if (holiday) throw rule('HOLIDAY', `${body.businessDate} (${weekdayName(body.businessDate)}) is a holiday${holiday.description ? `: ${holiday.description}` : ''}`);
    const [day] = await tx.insert(businessDays).values({ orgId: ctx.orgId, officeId, businessDate: body.businessDate, startedBy: ctx.userId, createdBy: ctx.userId, updatedBy: ctx.userId }).returning();
    return { date: body.businessDate, message: `Work day ${body.businessDate} started`, details: { businessDay: day } };
  });
});

// ---- Voucher collections (auto vouchers) ------------------------------------------------------------------
processRouter.post('/auto-vouchers', requirePage('process.voucher-collections'), async (req, res) => {
  const ctx = ctxOf(req);
  const officeId = targetOffice(ctx, z.object({ officeId: zOptId.optional() }).parse(req.body ?? {}).officeId);
  await run(req, res, 'auto-vouchers', officeId, {}, async (tx) => {
    const day = await requireOpenDay(tx, officeId);
    const out = await generateAutoVouchers(tx, ctx, officeId, day.businessDate);
    await tx.update(businessDays).set({ autoVouchersAt: new Date(), ledgerPostedAt: null }).where(eq(businessDays.id, day.id));
    return { date: day.businessDate, details: { businessDate: day.businessDate, ...out } };
  });
});

// ---- Post to ledger -----------------------------------------------------------------------------------------
processRouter.post('/post-to-ledger', requirePage('process.post-to-ledger'), async (req, res) => {
  const ctx = ctxOf(req);
  const officeId = targetOffice(ctx, z.object({ officeId: zOptId.optional() }).parse(req.body ?? {}).officeId);
  await run(req, res, 'post-to-ledger', officeId, {}, async (tx) => {
    const day = await requireOpenDay(tx, officeId);
    if (!day.autoVouchersAt) throw rule('VOUCHERS_NOT_GENERATED', 'Run "Voucher Collections" before posting to the ledger');
    await repostClosedDate(tx, officeId, day.businessDate);
    await tx.update(businessDays).set({ ledgerPostedAt: new Date() }).where(eq(businessDays.id, day.id));
    const [count] = await tx.select({ n: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${vouchers.totalDebit}), 0)` }).from(vouchers).where(and(eq(vouchers.officeId, officeId), eq(vouchers.trxDate, day.businessDate)));
    return { date: day.businessDate, details: { businessDate: day.businessDate, vouchers: count?.n ?? 0, total: m(count?.total ?? 0) } };
  });
});

// ---- Complete work process ----------------------------------------------------------------------------------
processRouter.post('/day-end', requirePage('process.complete-work-process'), async (req, res) => {
  const ctx = ctxOf(req);
  const officeId = targetOffice(ctx, z.object({ officeId: zOptId.optional() }).parse(req.body ?? {}).officeId);
  await run(req, res, 'day-end', officeId, {}, async (tx) => {
    const day = await requireOpenDay(tx, officeId);
    if (!day.autoVouchersAt) throw rule('VOUCHERS_NOT_GENERATED', 'Run "Voucher Collections" before completing the day');
    if (!day.ledgerPostedAt) throw rule('LEDGER_NOT_POSTED', 'Run "Post To Ledger" before completing the day');
    await tx.update(businessDays).set({ status: 'closed', endedAt: new Date(), endedBy: ctx.userId, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(businessDays.id, day.id));
    return { date: day.businessDate, message: `Work day ${day.businessDate} completed`, details: { businessDate: day.businessDate, nextDate: addDays(day.businessDate, 1) } };
  });
});

// ---- Manage day initial -------------------------------------------------------------------------------------
const dayInitials = Router();
processRouter.use('/day-initials', dayInitials);
dayInitials.use(requirePage('process.manage-day-initial'));
dayInitials.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const date = zOptDate.parse(req.query.businessDate ?? null);
  const rows = await db
    .select({ id: businessDays.id, officeId: businessDays.officeId, office: { id: offices.id, code: offices.code, name: offices.name }, officeCode: offices.code, officeName: offices.name, businessDate: businessDays.businessDate, status: businessDays.status, startedAt: businessDays.startedAt, autoVouchersAt: businessDays.autoVouchersAt, ledgerPostedAt: businessDays.ledgerPostedAt })
    .from(businessDays)
    .innerJoin(offices, eq(offices.id, businessDays.officeId))
    .where(and(inArray(businessDays.officeId, ctx.officeIds), date ? eq(businessDays.businessDate, date) : eq(businessDays.status, 'open')))
    .orderBy(offices.code);
  res.json({ data: rows, meta: { page: 1, pageSize: rows.length, total: rows.length } });
});
dayInitials.delete('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  const id = zId.parse(req.params.id);
  await db.transaction(async (tx) => {
    const [day] = await tx.select().from(businessDays).where(and(eq(businessDays.id, id), inArray(businessDays.officeId, ctx.officeIds)));
    if (!day) throw notFound('Day');
    if (day.status !== 'open') throw rule('INVALID_STATE', 'Only a running work day can be removed');
    const used = rowsOf(await tx.execute(sql`
      select (select count(*) from loan_transactions where office_id = ${day.officeId} and business_date = ${day.businessDate})
           + (select count(*) from savings_transactions where office_id = ${day.officeId} and business_date = ${day.businessDate})
           + (select count(*) from vouchers where office_id = ${day.officeId} and trx_date = ${day.businessDate})
           + (select count(*) from members where office_id = ${day.officeId} and approval_date = ${day.businessDate}) as n`));
    if (Number(used[0]?.n ?? 0) > 0) throw rule('INVALID_STATE', 'This day already has transactions and cannot be removed');
    await tx.delete(businessDays).where(eq(businessDays.id, day.id));
  });
  res.status(HTTP_NO_CONTENT).end();
});

// ---- Monthly process ----------------------------------------------------------------------------------------
async function assertNoOpenDayUpTo(tx: Tx, officeId: number, date: string): Promise<void> {
  const day = await openDay(tx, officeId);
  if (day && day.businessDate <= date) throw rule('PREVIOUS_DAY_OPEN', `Work day ${day.businessDate} is still running. Complete it first.`);
}

processRouter.post('/month-closing', requirePage('process.monthly-process'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ officeId: zOptId.optional(), processDate: zDate, force: z.boolean().optional() }).parse(req.body);
  const officeId = targetOffice(ctx, body.officeId);
  await run(req, res, 'month-closing', officeId, body, async (tx) => {
    const end = monthEnd(body.processDate);
    await assertNoOpenDayUpTo(tx, officeId, end);
    const last = await lastClosedDay(officeId, tx);
    if (!last || last.businessDate < monthStart(body.processDate)) throw rule('INVALID_STATE', 'No completed work day exists in this month');
    // Closing blocks every later day of the month, so it is refused while the month still has work days ahead (holidays at the month end are tolerated).
    if (!body.force && last.businessDate < addDays(end, -MONTH_END_WINDOW_DAYS)) {
      throw rule('INVALID_STATE', `The last completed work day is ${last.businessDate}. Complete the work days up to the month end (${end}) before the monthly process.`);
    }
    const closed = await latestClosing(tx, officeId, 'month');
    if (closed && closed >= end) throw rule('PERIOD_CLOSED', `The month up to ${closed} is already closed`);
    await tx.insert(periodClosings).values({ orgId: ctx.orgId, officeId, kind: 'month', periodEnd: end, closedBy: ctx.userId });
    return { date: end, message: `Month closed up to ${end}`, details: { periodEnd: end } };
  });
});

// ---- LLP voucher process ------------------------------------------------------------------------------------
// Loan classification by overdue age and the provision rate of each class (regulatory defaults).
const WATCHFUL_MAX_DAYS = 30;
const SUBSTANDARD_MAX_DAYS = 180;
const DOUBTFUL_MAX_DAYS = 365;
const REGULAR_RATE = 1;
const WATCHFUL_RATE = 5;
const SUBSTANDARD_RATE = 25;
const DOUBTFUL_RATE = 75;
const BAD_RATE = 100;
interface LoanClass {
  readonly key: string;
  readonly label: string;
  readonly maxDays: number;
  readonly rate: number;
}
export const LLP_CLASSES: readonly LoanClass[] = [
  { key: 'regular', label: 'Regular', maxDays: 0, rate: REGULAR_RATE },
  { key: 'watchful', label: 'Watchful (1-30 days)', maxDays: WATCHFUL_MAX_DAYS, rate: WATCHFUL_RATE },
  { key: 'substandard', label: 'Sub-standard (31-180 days)', maxDays: SUBSTANDARD_MAX_DAYS, rate: SUBSTANDARD_RATE },
  { key: 'doubtful', label: 'Doubtful (181-365 days)', maxDays: DOUBTFUL_MAX_DAYS, rate: DOUBTFUL_RATE },
  { key: 'bad', label: 'Bad loan (over 365 days)', maxDays: Number.MAX_SAFE_INTEGER, rate: BAD_RATE },
];

/** Classifies the outstanding loans of an office by the age of their oldest unpaid instalment. */
export async function loanClassification(tx: Tx | typeof db, officeId: number, asOf: string) {
  const rows = rowsOf(await tx.execute(sql`
    select l.id, (l.principal_amount - l.principal_paid) as outstanding,
           coalesce(${asOf}::date - (select min(s.due_date) from loan_schedules s where s.loan_id = l.id and s.due_date < ${asOf}::date and (s.principal_paid < s.principal_due or s.sc_paid < s.sc_due)), 0) as overdue_days
    from loans l where l.office_id = ${officeId} and l.status = 'disbursed' and l.disburse_date <= ${asOf}`));
  return LLP_CLASSES.map((c, index) => {
    const previousMax = index ? (LLP_CLASSES[index - 1]?.maxDays ?? 0) : -1;
    const mine = rows.filter((r) => Number(r.overdue_days) > previousMax && Number(r.overdue_days) <= c.maxDays);
    const outstanding = mine.reduce((a, r) => a.plus(r.outstanding as string), D(0));
    return { key: c.key, classification: c.label, rate: c.rate, loans: mine.length, outstanding: m(outstanding), provision: m(outstanding.times(c.rate).div(PERCENT)) };
  });
}

interface LlpLine {
  account: { id: number; code: string; name: string } | null;
  accountId: number;
  debit: string;
  credit: string;
}

processRouter.post('/llp-voucher', requirePage('process.llp-voucher-process'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ officeId: zOptId.optional(), processDate: zDate, preview: z.boolean().optional() }).parse(req.body);
  const officeId = targetOffice(ctx, body.officeId);
  const compute = async (tx: Tx | typeof db) => {
    const classes = await loanClassification(tx, officeId, body.processDate);
    const required = classes.reduce((a, c) => a.plus(c.provision), D(0));
    const [map] = await tx.select().from(productAccountMap).where(and(eq(productAccountMap.orgId, ctx.orgId), eq(productAccountMap.event, 'llp'), isNull(productAccountMap.productId)));
    if (!map) throw rule('MAPPING_MISSING', 'No account mapping for "Loan loss provision". Set it in Setup > Product Mapping.');
    const held = rowsOf(await tx.execute(sql`
      select coalesce(sum(l.credit - l.debit), 0) as balance from voucher_lines l join vouchers v on v.id = l.voucher_id
      where v.office_id = ${officeId} and l.account_id = ${map.creditAccountId} and v.trx_date <= ${body.processDate}`));
    const existing = D(held[0]?.balance as string);
    const diff = required.minus(existing);
    const accounts = await tx.select({ id: accCharts.id, code: accCharts.code, name: accCharts.name }).from(accCharts).where(inArray(accCharts.id, [map.debitAccountId, map.creditAccountId]));
    const acc = (id: number) => accounts.find((a) => a.id === id) ?? null;
    const line = (id: number, debit: Decimal, credit: Decimal): LlpLine => ({ account: acc(id), accountId: id, debit: m(debit), credit: m(credit) });
    // A higher requirement books more expense; a lower one releases provision (the entry is reversed).
    const [debitId, creditId] = diff.gt(0) ? [map.debitAccountId, map.creditAccountId] : [map.creditAccountId, map.debitAccountId];
    const lines: LlpLine[] = diff.isZero() ? [] : [line(debitId, diff.abs(), D(0)), line(creditId, D(0), diff.abs())];
    return { classes, requiredProvision: m(required), existingProvision: m(existing), adjustment: m(diff), lines };
  };
  if (body.preview) {
    res.json({ data: { status: 'preview', message: 'Preview', details: await compute(db) } });
    return;
  }
  await run(req, res, 'llp-voucher', officeId, body, async (tx) => {
    const closedMonth = await latestClosing(tx, officeId, 'month');
    if (closedMonth && body.processDate <= closedMonth) throw rule('PERIOD_CLOSED', `The month up to ${closedMonth} is closed`);
    const out = await compute(tx);
    if (!out.lines.length) return { date: body.processDate, message: 'Provision is already up to date', details: { ...out, voucher: null } };
    const voucher = await createVoucher(tx, {
      orgId: ctx.orgId, officeId, trxDate: body.processDate, voucherType: 'JV', description: `Loan loss provision as on ${body.processDate}`, sourceModule: 'period:llp',
      lines: out.lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit })), userId: ctx.userId,
    });
    await afterPeriodVoucher(tx, officeId, body.processDate);
    return { date: body.processDate, details: { ...out, voucher: { id: voucher.id, voucherNo: voucher.voucherNo } } };
  });
});

/** A voucher written by a period process: completed days are posted at once, a running day must be posted again. */
async function afterPeriodVoucher(tx: Tx, officeId: number, date: string): Promise<void> {
  const [day] = await tx.select().from(businessDays).where(and(eq(businessDays.officeId, officeId), eq(businessDays.businessDate, date)));
  if (day?.status === 'open') await markDayDirty(tx, day.id, 'vouchers');
  else await repostClosedDate(tx, officeId, date);
}

// ---- Half yearly saving interest ------------------------------------------------------------------------------
const halfYearOf = (date: string): { start: string; end: string } => {
  const y = yearOf(date);
  return monthOf(date) <= LAST_MONTH_OF_FIRST_HALF ? { start: `${y}-01-01`, end: `${y}-06-30` } : { start: `${y}-07-01`, end: `${y}-12-31` };
};

async function processDay(tx: Tx, officeId: number, processDate?: string | null): Promise<{ date: string; day?: BusinessDay }> {
  const day = await openDay(tx, officeId);
  if (processDate) return { date: processDate, day };
  if (day) return { date: day.businessDate, day };
  const last = await lastClosedDay(officeId, tx);
  if (!last) throw rule('DAY_NOT_OPEN', 'Work day is not started for this office');
  return { date: last.businessDate };
}

processRouter.post('/half-yearly-interest', requirePage('process.half-yearly-saving-interest'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ officeId: zOptId.optional(), processDate: zOptDate.optional() }).parse(req.body ?? {});
  const officeId = targetOffice(ctx, body.officeId);
  await run(req, res, 'half-yearly-interest', officeId, body, async (tx) => {
    const { date } = await processDay(tx, officeId, body.processDate);
    const period = halfYearOf(date);
    // Interest = monthly product: for every month of the half year, month-end balance x rate / 12.
    await tx.delete(savingsInterestCalcs).where(and(eq(savingsInterestCalcs.officeId, officeId), eq(savingsInterestCalcs.periodEnd, period.end), eq(savingsInterestCalcs.isAdded, false)));
    const inserted = rowsOf(await tx.execute(sql`
      insert into savings_interest_calcs (org_id, office_id, savings_account_id, period_start, period_end, balance, interest_rate, interest, created_by, updated_by)
      select a.org_id, a.office_id, a.id, ${period.start}::date, ${period.end}::date, a.balance, a.interest_rate,
             round(coalesce(sum(coalesce(b.balance_after, 0)), 0) * a.interest_rate / 1200, 2), ${ctx.userId}, ${ctx.userId}
      from savings_accounts a
      cross join lateral generate_series(${period.start}::date, least(${period.end}::date, ${date}::date), interval '1 month') as g(month_start)
      left join lateral (
        select t.balance_after from savings_transactions t
        where t.savings_account_id = a.id and t.business_date <= (g.month_start + interval '1 month' - interval '1 day')::date
        order by t.business_date desc, t.id desc limit 1) b on true
      where a.office_id = ${officeId} and a.status = 'active' and a.interest_rate > 0 and a.opening_date <= ${date}
        and not exists (select 1 from savings_interest_calcs c where c.savings_account_id = a.id and c.period_end = ${period.end}::date)
      group by a.id
      returning interest`));
    const total = inserted.reduce((a, r) => a.plus(r.interest as string), D(0));
    return { date, details: { periodStart: period.start, periodEnd: period.end, accounts: inserted.length, totalInterest: m(total) } };
  });
});

processRouter.get('/half-yearly-interest', requirePage('process.half-yearly-saving-interest', 'process.add-half-yearly-saving-interest'), async (req, res) => {
  const ctx = ctxOf(req);
  const officeId = targetOffice(ctx, req.query.officeId ? Number(req.query.officeId) : null);
  const rows = rowsOf(await db.execute(sql`
    select c.id, c.savings_account_id as "savingsAccountId", c.period_start as "periodStart", c.period_end as "periodEnd", c.balance, c.interest_rate as "interestRate",
           c.interest, c.is_added as "isAdded", c.added_date as "addedDate", mem.code as "memberCode", mem.name as "memberName", p.code as "productCode", a.account_no as "accountNo"
    from savings_interest_calcs c join savings_accounts a on a.id = c.savings_account_id join members mem on mem.id = a.member_id join products p on p.id = a.product_id
    where c.office_id = ${officeId} and c.period_end = (select max(period_end) from savings_interest_calcs where office_id = ${officeId})
    order by mem.code, p.code`));
  res.json({ data: rows, meta: { page: 1, pageSize: rows.length, total: rows.length } });
});

processRouter.post('/half-yearly-interest-add', requirePage('process.add-half-yearly-saving-interest'), async (req, res) => {
  const ctx = ctxOf(req);
  const officeId = targetOffice(ctx, z.object({ officeId: zOptId.optional() }).parse(req.body ?? {}).officeId);
  await run(req, res, 'half-yearly-interest-add', officeId, {}, async (tx) => {
    const day = await requireOpenDay(tx, officeId);
    const pending = await tx.select().from(savingsInterestCalcs).where(and(eq(savingsInterestCalcs.officeId, officeId), eq(savingsInterestCalcs.isAdded, false)));
    if (!pending.length) throw rule('INVALID_STATE', 'There is no calculated interest to add. Run "Half Yearly Saving Interest" first.');
    const payable = pending.filter((calc) => D(calc.interest).gt(0));
    await eachSeries(payable, (calc) =>
      applySavings(tx, calc.savingsAccountId, { kind: 'interest', source: 'process', interest: calc.interest, transType: 'transfer', businessDate: day.businessDate, remarks: `Half yearly interest ${calc.periodStart} to ${calc.periodEnd}`, userId: ctx.userId, allowInactive: true }),
    );
    await tx.update(savingsInterestCalcs).set({ isAdded: true, addedDate: day.businessDate, updatedBy: ctx.userId, updatedAt: new Date() }).where(inArray(savingsInterestCalcs.id, pending.map((calc) => calc.id)));
    const total = payable.reduce((a, calc) => a.plus(calc.interest), D(0));
    const accounts = payable.length;
    await markDayDirty(tx, day.id);
    return { date: day.businessDate, details: { accounts, totalInterest: m(total) } };
  });
});

// ---- Year closing ---------------------------------------------------------------------------------------------
/** Net income and expenditure of an office for a period, per transaction account (closing vouchers excluded). */
async function incomeExpenditure(tx: Tx | typeof db, orgId: number, officeId: number, start: string, end: string) {
  const rows = rowsOf(await tx.execute(sql`
    select a.id, a.code, a.name, root.code as root, sum(l.debit) as debit, sum(l.credit) as credit
    from voucher_lines l join vouchers v on v.id = l.voucher_id join acc_charts a on a.id = l.account_id
    join acc_charts root on root.id = coalesce(a.first_id, a.id)
    where v.org_id = ${orgId} and v.office_id = ${officeId} and v.trx_date between ${start} and ${end}
      and coalesce(v.source_module, '') <> 'period:year-closing' and root.code in ('3', '4')
    group by a.id, a.code, a.name, root.code order by a.code`));
  let income = D(0);
  let expenditure = D(0);
  const accounts = rows.map((r) => {
    const net = r.root === '3' ? D(r.credit as string).minus(r.debit as string) : D(r.debit as string).minus(r.credit as string);
    if (r.root === '3') income = income.plus(net);
    else expenditure = expenditure.plus(net);
    return { accountId: Number(r.id), code: r.code as string, name: r.name as string, type: r.root === '3' ? 'income' : 'expenditure', amount: m(net) };
  });
  return { accounts, income: m(income), expenditure: m(expenditure), surplus: m(income.minus(expenditure)) };
}

async function yearChecks(tx: Tx | typeof db, ctx: Ctx, officeId: number, date: string) {
  const fy = await fiscalYear(ctx.orgId, date);
  const day = await openDay(tx, officeId);
  const last = await lastClosedDay(officeId, tx);
  const closedMonth = await latestClosing(tx, officeId, 'month');
  const closedYear = await latestClosing(tx, officeId, 'year');
  const unposted = rowsOf(await tx.execute(sql`select count(*)::int as n from vouchers where office_id = ${officeId} and trx_date between ${fy.start} and ${fy.end} and is_posted = false`));
  const checks = [
    { key: 'noRunningDay', label: 'No work day is running in the year', ok: !day || day.businessDate > fy.end },
    { key: 'lastDayDone', label: `Work days are completed up to the year end (${fy.end})`, ok: !!last && (last.businessDate >= fy.end || (!!closedMonth && closedMonth >= fy.end)) },
    { key: 'monthsClosed', label: 'Monthly process is done for the last month', ok: !!closedMonth && closedMonth >= fy.end },
    { key: 'vouchersPosted', label: 'All vouchers of the year are posted', ok: Number(unposted[0]?.n ?? 0) === 0 },
    { key: 'notClosed', label: 'The year is not closed yet', ok: !closedYear || closedYear < fy.end },
  ];
  return { fy, checks, ready: checks.every((c) => c.ok) };
}

processRouter.post('/pre-year-closing', requirePage('process.pre-year-closing'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ officeId: zOptId.optional(), processDate: zOptDate.optional() }).parse(req.body ?? {});
  const officeId = targetOffice(ctx, body.officeId);
  await run(req, res, 'pre-year-closing', officeId, body, async (tx) => {
    const { date } = await processDay(tx, officeId, body.processDate);
    const { fy, checks, ready } = await yearChecks(tx, ctx, officeId, date);
    const summary = await incomeExpenditure(tx, ctx.orgId, officeId, fy.start, fy.end);
    if (ready) await tx.insert(periodClosings).values({ orgId: ctx.orgId, officeId, kind: 'pre_year', periodEnd: fy.end, closedBy: ctx.userId }).onConflictDoNothing();
    return { date, message: ready ? 'Pre year closing completed. The year is ready to close.' : 'The year is not ready to close yet', details: { financialYear: fy.label, periodStart: fy.start, periodEnd: fy.end, ready, checks, ...summary } };
  });
});

processRouter.post('/year-closing', requirePage('process.year-closing'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ officeId: zOptId.optional(), processDate: zOptDate.optional() }).parse(req.body ?? {});
  const officeId = targetOffice(ctx, body.officeId);
  await run(req, res, 'year-closing', officeId, body, async (tx) => {
    const { date } = await processDay(tx, officeId, body.processDate);
    const { fy, checks, ready } = await yearChecks(tx, ctx, officeId, date);
    if (!ready) throw rule('INVALID_STATE', `The year cannot be closed: ${checks.filter((c) => !c.ok).map((c) => c.label).join('; ')} (not fulfilled)`);
    const pre = await tx.select().from(periodClosings).where(and(eq(periodClosings.officeId, officeId), eq(periodClosings.kind, 'pre_year'), eq(periodClosings.periodEnd, fy.end)));
    if (!pre.length) throw rule('INVALID_STATE', 'Run "Pre Year Closing" first');
    const summary = await incomeExpenditure(tx, ctx.orgId, officeId, fy.start, fy.end);
    const [surplusAccount] = await tx.select().from(accCharts).where(and(eq(accCharts.orgId, ctx.orgId), eq(accCharts.category, 'retained_surplus')));
    const [fallback] = surplusAccount ? [surplusAccount] : await tx.select().from(accCharts).where(and(eq(accCharts.orgId, ctx.orgId), eq(accCharts.code, '2102')));
    if (!fallback) throw rule('MAPPING_MISSING', 'No "Retained Surplus" account (code 2102) exists in the chart of accounts');
    const lines = summary.accounts
      .filter((a) => !D(a.amount).isZero())
      .map((a) => {
        const amount = D(a.amount);
        const debitSide = a.type === 'income' ? amount.gt(0) : amount.lt(0);
        return debitSide ? { accountId: a.accountId, debit: m(amount.abs()) } : { accountId: a.accountId, credit: m(amount.abs()) };
      });
    const surplus = D(summary.surplus);
    let voucher: { id: number; voucherNo: string } | null = null;
    if (lines.length) {
      if (!surplus.isZero()) lines.push(surplus.gt(0) ? { accountId: fallback.id, credit: m(surplus) } : { accountId: fallback.id, debit: m(surplus.abs()) });
      const v = await createVoucher(tx, { orgId: ctx.orgId, officeId, trxDate: fy.end, voucherType: 'JV', description: `Year closing ${fy.label}`, isAuto: true, sourceModule: 'period:year-closing', lines, userId: ctx.userId });
      await repostClosedDate(tx, officeId, fy.end);
      voucher = { id: v.id, voucherNo: v.voucherNo };
    }
    await tx.insert(periodClosings).values({ orgId: ctx.orgId, officeId, kind: 'year', periodEnd: fy.end, closedBy: ctx.userId });
    return { date: fy.end, message: `Year ${fy.label} closed`, details: { financialYear: fy.label, periodEnd: fy.end, ...summary, voucher } };
  });
});

export { incomeExpenditure, fiscalYear };
