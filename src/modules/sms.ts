import { and, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/client.js';
import { centers, loans, members, offices, paymentLogs, settings, smsConfig, smsQueue } from '../db/schema/index.js';
import { decryptSecret, encryptSecret } from '../lib/auth.js';
import { mapSeries } from '../lib/async.js';
import { requireOpenDay } from '../lib/businessDay.js';
import { ctxOf, type Ctx } from '../lib/context.js';
import { attach, parseListQuery, type ListQuery } from '../lib/crud.js';
import { addDays, monthEnd } from '../lib/dates.js';
import { D, m } from '../lib/money.js';
import { fieldError, rule } from '../lib/errors.js';
import { zId, zOptId, zOptText, zText } from '../lib/zod.js';
import { requirePage } from '../middleware/auth.js';
import { HTTP_CREATED, likePattern, rowsOf, type Row } from './finance/shared.js';

type QueueRow = typeof smsQueue.$inferSelect;
type Config = typeof smsConfig.$inferSelect;

const SINGLE_SMS_LENGTH = 160;
const SINGLE_UNICODE_SMS_LENGTH = 70;
const MAX_ERROR_LENGTH = 300;
const MAX_BULK_SEND = 500;
const STATUS_LABEL: Record<string, string> = { not_sent: 'pending', sent: 'sent', failed: 'failed' };
const STATUS_FILTER: Record<string, string> = { pending: 'not_sent', not_send: 'not_sent', not_sent: 'not_sent', sent: 'sent', success: 'sent', failed: 'failed' };

/**
 * Plain (GSM) text fits 160 characters in one SMS; any other script, such as Bangla, fits 70.
 * Matches "Paid 500 Tk"; does not match "টাকা".
 * https://regex101.com/?regex=%5E%5B%5Cx00-%5Cx7F%5D*%24&testString=Paid%20500%20Tk
 */
const isPlainText = (message: string): boolean => /^[\x00-\x7F]*$/.test(message);
const smsCountOf = (message: string): number => Math.max(1, Math.ceil(message.length / (isPlainText(message) ? SINGLE_SMS_LENGTH : SINGLE_UNICODE_SMS_LENGTH)));

export const smsRouter = Router();

// ---- gateway configuration --------------------------------------------------------------------------------------
const canConfig = requirePage('security.sms-config');
const presentConfig = (row: Config | undefined): Row => ({
  provider: row?.provider ?? 'twilio', accountSid: row?.accountSid ?? null, phoneNo: row?.phoneNo ?? null, isActive: row?.isActive ?? false, hasAuthToken: !!row?.authTokenEnc,
});

smsRouter.get('/config', canConfig, async (req, res) => {
  const [row] = await db.select().from(smsConfig).where(eq(smsConfig.orgId, ctxOf(req).orgId));
  res.json({ data: presentConfig(row) });
});

const configSchema = z.object({ accountSid: zOptText.optional(), authToken: zOptText.optional(), phoneNo: zOptText.optional(), isActive: z.boolean().optional() });
smsRouter.put('/config', canConfig, async (req, res) => {
  const ctx = ctxOf(req);
  const body = configSchema.parse(req.body);
  const values = {
    accountSid: body.accountSid ?? null, phoneNo: body.phoneNo ?? null, isActive: body.isActive ?? true, updatedBy: ctx.userId, updatedAt: new Date(),
    ...(body.authToken ? { authTokenEnc: encryptSecret(body.authToken) } : {}),
  };
  const [row] = await db.insert(smsConfig).values({ orgId: ctx.orgId, createdBy: ctx.userId, ...values }).onConflictDoUpdate({ target: smsConfig.orgId, set: values }).returning();
  res.json({ data: presentConfig(row) });
});

// ---- sending ----------------------------------------------------------------------------------------------------
interface SendResult {
  ok: boolean;
  error?: string;
}

/** Hands one message to the SMS gateway. Never throws: the outcome is stored on the queue row. */
async function deliver(config: Config | undefined, row: QueueRow): Promise<SendResult> {
  if (!config?.isActive || !config.accountSid || !config.authTokenEnc || !config.phoneNo) return { ok: false, error: 'SMS gateway is not configured (Security > SMS Config)' };
  try {
    const credentials = Buffer.from(`${config.accountSid}:${decryptSecret(config.authTokenEnc)}`).toString('base64');
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: row.mobileNo, From: config.phoneNo, Body: row.message }),
    });
    return response.ok ? { ok: true } : { ok: false, error: `Gateway answered ${response.status}: ${(await response.text()).slice(0, MAX_ERROR_LENGTH)}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message.slice(0, MAX_ERROR_LENGTH) : 'Sending failed' };
  }
}

async function sendRows(ctx: Ctx, rows: QueueRow[]): Promise<{ sent: number; failed: number }> {
  const [config] = await db.select().from(smsConfig).where(eq(smsConfig.orgId, ctx.orgId));
  const results = await mapSeries(rows, async (row) => {
    const result = await deliver(config, row);
    await db
      .update(smsQueue)
      .set({ status: result.ok ? 'sent' : 'failed', sentAt: result.ok ? new Date() : null, error: result.error ?? null, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(eq(smsQueue.id, row.id));
    return result.ok;
  });
  const sent = results.filter(Boolean).length;
  return { sent, failed: results.length - sent };
}

const queueValues = (ctx: Ctx, officeId: number, memberId: number | null, mobileNo: string, message: string, smsType: string) => ({
  orgId: ctx.orgId, officeId, memberId, mobileNo, message, smsType, messageLength: message.length, smsCount: smsCountOf(message), createdBy: ctx.userId, updatedBy: ctx.userId,
});

const sendSchema = z.object({ memberId: zOptId.optional(), mobileNo: zOptText.optional(), message: zText, smsType: z.string().default('general') });
smsRouter.post('/send', requirePage('sms.send-sms'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = sendSchema.parse(req.body);
  const [member] = body.memberId ? await db.select().from(members).where(and(eq(members.id, body.memberId), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds))) : [];
  if (body.memberId && !member) throw fieldError('memberId', 'Member not found');
  const mobileNo = body.mobileNo ?? member?.phone;
  if (!mobileNo) throw fieldError('mobileNo', 'Mobile No is required');
  const [row] = await db.insert(smsQueue).values(queueValues(ctx, member?.officeId ?? ctx.officeId, member?.id ?? null, mobileNo, body.message, body.smsType)).returning();
  const outcome = await sendRows(ctx, [row as QueueRow]);
  const [saved] = await db.select().from(smsQueue).where(eq(smsQueue.id, (row as QueueRow).id));
  res.status(HTTP_CREATED).json({ data: { ...saved, status: STATUS_LABEL[saved?.status ?? 'not_sent'], ...outcome } });
});

// ---- queue, logs and summary ------------------------------------------------------------------------------------
const officeFilter = (ctx: Ctx, raw: Record<string, string>): SQL => {
  const asked = (raw.officeIds ?? raw.officeId ?? '').split(',').map(Number).filter((id) => ctx.officeIds.includes(id));
  return inArray(smsQueue.officeId, asked.length ? asked : ctx.officeIds);
};

async function listQueue(ctx: Ctx, lq: ListQuery, extra: (SQL | undefined)[] = []) {
  const status = STATUS_FILTER[lq.raw.status ?? lq.raw.filterType ?? ''];
  const pattern = lq.q ? likePattern(lq.q) : undefined;
  const where = and(
    eq(smsQueue.orgId, ctx.orgId), officeFilter(ctx, lq.raw),
    status ? eq(smsQueue.status, status) : undefined,
    lq.raw.filterType === 'greetings' ? eq(smsQueue.smsType, 'greetings') : undefined,
    lq.raw.smsType ? eq(smsQueue.smsType, lq.raw.smsType) : undefined,
    lq.raw.dateFrom ? gte(smsQueue.queuedAt, new Date(`${lq.raw.dateFrom}T00:00:00Z`)) : undefined,
    lq.raw.dateTo ? lt(smsQueue.queuedAt, new Date(`${addDays(lq.raw.dateTo, 1)}T00:00:00Z`)) : undefined,
    pattern ? or(ilike(smsQueue.mobileNo, pattern), ilike(smsQueue.message, pattern)) : undefined,
    ...extra,
  );
  const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(smsQueue).where(where);
  const rows = await db.select().from(smsQueue).where(where).orderBy(desc(smsQueue.queuedAt), desc(smsQueue.id)).limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  const withNames = await attach(rows as Row[], { member: { fk: 'memberId', table: members }, office: { fk: 'officeId', table: offices } });
  const data = withNames.map((r) => ({ ...r, status: STATUS_LABEL[r.status as string] ?? r.status, receiver: r.mobileNo, text: r.message, type: r.smsType }));
  return { data, meta: { page: lq.page, pageSize: lq.pageSize, total: count?.total ?? 0 } };
}

const canQueue = requirePage('sms.send-sms-bulk', 'transactions.loan-collections-sms');
smsRouter.get('/queue', canQueue, async (req, res) => void res.json(await listQueue(ctxOf(req), parseListQuery(req))));
smsRouter.get('/logs', requirePage('security.sms-loig'), async (req, res) => void res.json(await listQueue(ctxOf(req), parseListQuery(req))));

smsRouter.post('/queue/send', canQueue, async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ ids: z.array(zId).optional() }).parse(req.body ?? {});
  const rows = await db
    .select()
    .from(smsQueue)
    .where(and(eq(smsQueue.orgId, ctx.orgId), inArray(smsQueue.officeId, ctx.officeIds), inArray(smsQueue.status, ['not_sent', 'failed']), body.ids?.length ? inArray(smsQueue.id, body.ids) : undefined))
    .limit(MAX_BULK_SEND);
  res.json({ data: { status: 'success', selected: rows.length, ...(await sendRows(ctx, rows)) } });
});

/** Loan Collections SMS: queues one message per loan collection of the running work day (once per collection). */
smsRouter.post('/queue/loan-collections', requirePage('transactions.loan-collections-sms', 'sms.send-sms-bulk'), async (req, res) => {
  const ctx = ctxOf(req);
  const day = await requireOpenDay(db, ctx.officeId);
  const marker = `loan_collection:${day.businessDate}`;
  const rows = rowsOf(await db.execute(sql`
    select mb.id as member_id, mb.phone, mb.name, l.loan_no, sum(t.total) as paid, min(l.principal_amount - l.principal_paid) as balance
    from loan_transactions t join loans l on l.id = t.loan_id join members mb on mb.id = t.member_id
    where t.office_id = ${ctx.officeId} and t.business_date = ${day.businessDate} and t.kind in ('collection', 'special_collection') and coalesce(mb.phone, '') <> ''
      and not exists (select 1 from sms_queue q where q.member_id = mb.id and q.sms_type = ${marker})
    group by mb.id, mb.phone, mb.name, l.loan_no`));
  if (!rows.length) throw rule('INVALID_STATE', 'There is no new loan collection to send SMS for');
  const values = rows.map((r) =>
    queueValues(ctx, ctx.officeId, Number(r.member_id), String(r.phone), `Dear ${String(r.name)}, your payment of Tk ${String(r.paid)} against loan ${String(r.loan_no)} is received on ${day.businessDate}. Loan balance Tk ${String(r.balance)}.`, marker),
  );
  await db.insert(smsQueue).values(values);
  res.status(HTTP_CREATED).json({ data: { status: 'success', queued: values.length } });
});

/** SMS billing: one bill per calendar month of sent messages, priced at the `sms.rate` setting (taka per SMS part). */
smsRouter.get('/billing', requirePage('sms.sms-report'), async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const [rateRow] = await db.select({ value: settings.value }).from(settings).where(and(eq(settings.orgId, ctx.orgId), eq(settings.key, 'sms.rate')));
  const rate = D(String(rateRow?.value ?? 0));
  const month = sql<string>`to_char(${smsQueue.sentAt}, 'YYYY-MM')`;
  const rows = await db
    .select({ month, smsCount: sql<number>`sum(${smsQueue.smsCount})::int` })
    .from(smsQueue)
    .where(
      and(
        eq(smsQueue.orgId, ctx.orgId), officeFilter(ctx, lq.raw), eq(smsQueue.status, 'sent'),
        lq.raw.dateFrom ? gte(smsQueue.sentAt, new Date(`${lq.raw.dateFrom}T00:00:00Z`)) : undefined,
        lq.raw.dateTo ? lt(smsQueue.sentAt, new Date(`${addDays(lq.raw.dateTo, 1)}T00:00:00Z`)) : undefined,
      ),
    )
    .groupBy(month)
    .orderBy(month);
  const data = rows.map((r) => {
    const fromDate = `${r.month}-01`;
    const toDate = monthEnd(fromDate);
    return {
      billNo: `SMS-${r.month.replace('-', '')}`, billDate: toDate, fromDate, toDate, smsCount: r.smsCount, rate: m(rate), amount: m(rate.times(r.smsCount)), status: 'unbilled',
    };
  });
  res.json({ data, meta: { page: 1, pageSize: data.length, total: data.length, smsCount: data.reduce((a, r) => a + r.smsCount, 0), amount: m(data.reduce((a, r) => a.plus(r.amount), D(0))) } });
});

smsRouter.get('/summary', requirePage('sms.sms-report'), async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const rows = await db
    .select({ sentOn: sql<string>`${smsQueue.sentAt}::date`, smsCount: sql<number>`sum(${smsQueue.smsCount})::int`, messages: sql<number>`count(*)::int` })
    .from(smsQueue)
    .where(
      and(
        eq(smsQueue.orgId, ctx.orgId), officeFilter(ctx, lq.raw), eq(smsQueue.status, 'sent'),
        lq.raw.dateFrom ? gte(smsQueue.sentAt, new Date(`${lq.raw.dateFrom}T00:00:00Z`)) : undefined,
        lq.raw.dateTo ? lt(smsQueue.sentAt, new Date(`${addDays(lq.raw.dateTo, 1)}T00:00:00Z`)) : undefined,
      ),
    )
    .groupBy(sql`${smsQueue.sentAt}::date`)
    .orderBy(sql`${smsQueue.sentAt}::date`);
  res.json({ data: rows, meta: { page: 1, pageSize: rows.length, total: rows.length, smsCount: rows.reduce((a, r) => a + r.smsCount, 0) } });
});

// ---- payment log ------------------------------------------------------------------------------------------------
export const paymentLogsRouter = Router();
paymentLogsRouter.get('/', requirePage('security.pnm-loig'), async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const where = and(
    eq(paymentLogs.orgId, ctx.orgId), inArray(paymentLogs.officeId, ctx.officeIds),
    lq.raw.dateFrom ? gte(paymentLogs.paidAt, new Date(`${lq.raw.dateFrom}T00:00:00Z`)) : undefined,
    lq.raw.dateTo ? lt(paymentLogs.paidAt, new Date(`${addDays(lq.raw.dateTo, 1)}T00:00:00Z`)) : undefined,
  );
  const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(paymentLogs).where(where);
  const rows = await db.select().from(paymentLogs).where(where).orderBy(desc(paymentLogs.paidAt)).limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  const data = await attach(rows as Row[], { office: { fk: 'officeId', table: offices }, center: { fk: 'centerId', table: centers }, loan: { fk: 'loanId', table: loans, fields: ['id', 'loanNo'], nameField: 'loanNo' } });
  res.json({ data, meta: { page: lq.page, pageSize: lq.pageSize, total: count?.total ?? 0 } });
});
