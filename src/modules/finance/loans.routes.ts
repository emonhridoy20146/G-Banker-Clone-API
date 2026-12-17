import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db, type DbOrTx } from '../../db/client.js';
import {
  accCharts, approvalCeilings, centers, employees, investors, loanSchedules, loanTransactions, loans, members, offices, products, purposes, settings,
} from '../../db/schema/index.js';
import { markDayDirty, requireOpenDay } from '../../lib/businessDay.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { nextCounter } from '../../lib/counters.js';
import { attach, parseListQuery } from '../../lib/crud.js';
import { fieldError, notFound, rule } from '../../lib/errors.js';
import { HTTP_CREATED, HTTP_NO_CONTENT } from '../../lib/http.js';
import { likePattern } from '../../lib/sql.js';
import { auditAs } from '../../middleware/audit.js';
import { D, m } from '../../lib/money.js';
import { zDate, zId, zInt, zMoney, zOptDate, zOptId, zOptText } from '../../lib/zod.js';
import { requireAccess, requirePage } from '../../middleware/auth.js';
import { buildSchedule, firstDueDate, nextLoanTerm, principalBalance, quoteLoan, scBalance, type Loan } from './loan.service.js';

type Row = Record<string, unknown>;
const T = 'transactions.disbursements';
const PERCENT = 100;
const LOAN_SERIAL_DIGITS = 7;
const EMP_KEYS = ['selfFullMale', 'selfFullFemale', 'selfPartMale', 'selfPartFemale', 'wageFullMale', 'wageFullFemale', 'wagePartMale', 'wagePartFemale'] as const;
const empColumn = (k: string): string => `emp${k[0]?.toUpperCase()}${k.slice(1)}`;

const employmentSchema = z.object(Object.fromEntries(EMP_KEYS.map((k) => [k, zInt.min(0).default(0)])) as Record<(typeof EMP_KEYS)[number], z.ZodDefault<typeof zInt>>);
const proposalSchema = z.object({
  memberId: zId,
  productId: zId,
  purposeId: zOptId.optional(),
  investorId: zOptId.optional(),
  frequencyMode: z.enum(['D', 'W', 'M']).optional(),
  disbursementType: z.enum(['full', 'partial']).default('full'),
  appliedAmount: zMoney,
  coApplicantName: zOptText.optional(),
  passbookRegisterId: zOptId.optional(),
  transType: z.enum(['cash', 'bank', 'Cash', 'Bank']).default('cash').transform((v) => v.toLowerCase()),
  bankName: zOptText.optional(),
  bankBranch: zOptText.optional(),
  chequeNo: zOptText.optional(),
  employment: employmentSchema.optional(),
});

const DISBURSED_STATES = new Set(['disbursed', 'paid_off', 'written_off']);
/** The loan amount shown on screens: disbursed principal once paid out, else the approved or applied amount. */
const principalLoanOf = (l: Row): unknown => {
  if (DISBURSED_STATES.has(String(l.status))) return l.principalAmount;
  return D(l.approvedAmount as string).gt(0) ? l.approvedAmount : l.appliedAmount;
};

export function presentLoan(l: Row): Row {
  const empColumns = new Set<string>(EMP_KEYS.map((k) => empColumn(k)));
  const out: Row = Object.fromEntries(Object.entries(l).filter(([k]) => !empColumns.has(k)));
  const employment: Row = Object.fromEntries(EMP_KEYS.map((k) => [k, l[empColumn(k)] ?? 0]));
  const loan = l as unknown as Loan;
  return {
    ...out,
    employment,
    principalLoan: principalLoanOf(l),
    principalBalance: m(principalBalance(loan)),
    scBalance: m(scBalance(loan)),
    scCharge: l.scTotal,
    disburseAmountWithSc: m(D(l.principalAmount as string).plus(l.scTotal as string)),
    installmentTotal: m(D(l.loanInstallment as string).plus(l.scInstallment as string)),
  };
}

const RELATIONS = {
  office: { fk: 'officeId', table: offices },
  center: { fk: 'centerId', table: centers },
  member: { fk: 'memberId', table: members },
  product: { fk: 'productId', table: products },
  purpose: { fk: 'purposeId', table: purposes },
  investor: { fk: 'investorId', table: investors },
  employee: { fk: 'employeeId', table: employees },
  bankAccount: { fk: 'bankAccountId', table: accCharts },
};

async function findLoan(ctx: Ctx, id: number, tx: DbOrTx = db): Promise<Loan> {
  const [loan] = await tx.select().from(loans).where(and(eq(loans.id, id), eq(loans.orgId, ctx.orgId), inArray(loans.officeId, ctx.officeIds)));
  if (!loan) throw notFound('Loan');
  return loan;
}
const one = async (loan: Loan, tx: DbOrTx = db): Promise<Row> => presentLoan(((await attach([loan as Row], RELATIONS, tx))[0] as Row));

/** Validates member, product and amount and returns the calculated proposal columns. */
async function proposalValues(tx: DbOrTx, ctx: Ctx, body: z.infer<typeof proposalSchema>, existing?: Loan): Promise<Row> {
  const [member] = await tx.select().from(members).where(and(eq(members.id, body.memberId), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds)));
  if (!member) throw fieldError('memberId', 'Member not found');
  if (member.status !== 'active') throw rule('INVALID_STATE', 'Only an approved, active member can get a loan');
  const [product] = await tx.select().from(products).where(and(eq(products.id, body.productId), eq(products.orgId, ctx.orgId)));
  if (!product || product.productType !== 'loan' || !product.isActive) throw fieldError('productId', 'Choose a loan product');
  const amount = D(body.appliedAmount);
  if (amount.lte(0)) throw fieldError('appliedAmount', 'Applied amount is required');
  if (D(product.minLimit).gt(0) && amount.lt(product.minLimit)) throw rule('LIMIT_EXCEEDED', `Applied amount is below the product minimum (${product.minLimit})`);
  if (D(product.maxLimit).gt(0) && amount.gt(product.maxLimit)) throw rule('LIMIT_EXCEEDED', `Applied amount is above the product maximum (${product.maxLimit})`);
  const [dual] = await tx.select().from(settings).where(and(eq(settings.orgId, ctx.orgId), eq(settings.key, 'loan.allow_dual')));
  if (dual?.value !== true) {
    const [open] = await tx
      .select({ id: loans.id, loanNo: loans.loanNo })
      .from(loans)
      .where(and(eq(loans.memberId, member.id), eq(loans.productId, product.id), inArray(loans.status, ['proposed', 'approved', 'disbursed']), existing ? sql`${loans.id} <> ${existing.id}` : undefined));
    if (open) throw rule('OPEN_LOAN_EXISTS', `This member already has an open loan of this product (${open.loanNo})`);
  }
  const [center] = await tx.select().from(centers).where(eq(centers.id, member.centerId));
  const [office] = await tx.select().from(offices).where(eq(offices.id, member.officeId));
  const quote = quoteLoan(product, body.appliedAmount);
  const employment: Row = Object.fromEntries(EMP_KEYS.map((k) => [empColumn(k), body.employment?.[k] ?? 0]));
  return {
    officeId: member.officeId, centerId: member.centerId, memberId: member.id, productId: product.id, purposeId: body.purposeId ?? null,
    investorId: body.investorId ?? office?.investorId ?? null, employeeId: center?.employeeId ?? null,
    frequencyMode: product.paymentFrequency, disbursementType: body.disbursementType, appliedAmount: body.appliedAmount, scRate: product.scRate,
    duration: quote.duration, loanInstallment: quote.loanInstallment, scInstallment: quote.scInstallment, scTotal: quote.scTotal,
    coApplicantName: body.coApplicantName ?? member.coApplicantName ?? null, passbookRegisterId: body.passbookRegisterId ?? null, transType: body.transType,
    bankName: body.bankName ?? null, bankBranch: body.bankBranch ?? null, chequeNo: body.chequeNo ?? null, ...employment,
    loanTerm: existing?.loanTerm ?? (await nextLoanTerm(tx, member.id, product)),
    _officeCode: office?.code,
  };
}

export const loansRouter = Router();
const canRead = requireAccess([`${T}.loan-proposal`, `${T}.loan-approvals-elegible`, `${T}.loan-disbursements`, `${T}.partial-disbursements`], ['transactions.collections', 'transactions.corrections-and-others', 'transfers.disbursement-transfer', 'reports.ledger']);
const canPropose = requirePage(`${T}.loan-proposal`);
const canApprove = requirePage(`${T}.loan-approvals-elegible`);
const canDisburse = requirePage(`${T}.loan-disbursements`);
const canPartial = requirePage(`${T}.partial-disbursements`);

/**
 * Separator of the status filter list: a comma or a pipe.
 * Example: "disbursed,paid_off" and "disbursed|paid_off" both give two statuses; "disbursed paid_off" gives one.
 * https://regex101.com/?regex=%5B%2C%7C%5D&testString=disbursed%2Cpaid_off
 */
const STATUS_SEPARATOR = /[,|]/;
loansRouter.get('/', canRead, async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const raw = lq.raw;
  const pattern = lq.q ? likePattern(lq.q) : undefined;
  const where: (SQL | undefined)[] = [
    eq(loans.orgId, ctx.orgId),
    raw.officeId && ctx.officeIds.includes(Number(raw.officeId)) ? eq(loans.officeId, Number(raw.officeId)) : inArray(loans.officeId, ctx.officeIds),
    raw.status ? inArray(loans.status, raw.status.split(STATUS_SEPARATOR)) : undefined,
    raw.centerId ? eq(loans.centerId, Number(raw.centerId)) : undefined,
    raw.memberId ? eq(loans.memberId, Number(raw.memberId)) : undefined,
    raw.productId ? eq(loans.productId, Number(raw.productId)) : undefined,
    raw.disbursementType ? eq(loans.disbursementType, raw.disbursementType) : undefined,
    raw.disburseDate ? eq(loans.disburseDate, raw.disburseDate) : undefined,
    raw.mainProductCode ? sql`${loans.productId} in (select id from products where main_product_code = ${raw.mainProductCode})` : undefined,
    pattern ? or(ilike(loans.loanNo, pattern), sql`${loans.memberId} in (select id from members where org_id = ${ctx.orgId} and (code ilike ${pattern} or name ilike ${pattern}))`) : undefined,
  ];
  const cond = and(...where);
  const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)::int` }).from(loans).where(cond);
  let query = db.select().from(loans).where(cond).orderBy(desc(loans.id)).$dynamic();
  if (!lq.all) query = query.limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  const rows = await query;
  res.json({ data: (await attach(rows as Row[], RELATIONS)).map(presentLoan), meta: { page: lq.all ? 1 : lq.page, pageSize: lq.all ? rows.length : lq.pageSize, total } });
});

// Read-only boxes of the proposal form.
const calcSchema = z.object({ productId: zId, amount: zMoney, memberId: zOptId.optional() });
const calculate = async (ctx: Ctx, input: z.infer<typeof calcSchema>) => {
  const [product] = await db.select().from(products).where(and(eq(products.id, input.productId), eq(products.orgId, ctx.orgId)));
  if (!product || product.productType !== 'loan') throw fieldError('productId', 'Choose a loan product');
  const quote = quoteLoan(product, input.amount);
  return {
    loanInstallment: quote.loanInstallment, scInstallment: quote.scInstallment, duration: quote.duration, scRate: quote.scRate, scTotal: quote.scTotal,
    totalPayable: quote.totalPayable, frequencyMode: product.paymentFrequency, minLimit: product.minLimit, maxLimit: product.maxLimit,
    loanTerm: input.memberId ? await nextLoanTerm(db, input.memberId, product) : null,
  };
};
loansRouter.post('/calculate', canRead, async (req, res) => void res.json({ data: await calculate(ctxOf(req), calcSchema.parse(req.body)) }));
loansRouter.get('/quote', canRead, async (req, res) => void res.json({ data: await calculate(ctxOf(req), calcSchema.parse(req.query)) }));

loansRouter.get('/:id', canRead, async (req, res) => void res.json({ data: await one(await findLoan(ctxOf(req), Number(req.params.id) || 0)) }));
loansRouter.get('/:id/schedule', canRead, async (req, res) => {
  const loan = await findLoan(ctxOf(req), Number(req.params.id) || 0);
  res.json({ data: await db.select().from(loanSchedules).where(eq(loanSchedules.loanId, loan.id)).orderBy(asc(loanSchedules.installmentNo)) });
});
loansRouter.get('/:id/transactions', canRead, async (req, res) => {
  const loan = await findLoan(ctxOf(req), Number(req.params.id) || 0);
  res.json({ data: await db.select().from(loanTransactions).where(eq(loanTransactions.loanId, loan.id)).orderBy(asc(loanTransactions.businessDate), asc(loanTransactions.id)) });
});

loansRouter.post('/', canPropose, async (req, res) => {
  const ctx = ctxOf(req);
  const body = proposalSchema.parse(req.body);
  const loan = await db.transaction(async (tx) => {
    const { _officeCode, ...values } = await proposalValues(tx, ctx, body);
    const day = await requireOpenDay(tx, values.officeId as number);
    const serial = await nextCounter(tx, ctx.orgId, `loan:${values.officeId as number}`, 'no');
    const [row] = await tx
      .insert(loans)
      .values({ ...values, orgId: ctx.orgId, loanNo: `${_officeCode as string}L${String(serial).padStart(LOAN_SERIAL_DIGITS, '0')}`, status: 'proposed', proposalDate: day.businessDate, createdBy: ctx.userId, updatedBy: ctx.userId } as never)
      .returning();
    return row as Loan;
  });
  res.status(HTTP_CREATED).json({ data: await one(loan) });
});
loansRouter.put('/:id', canPropose, async (req, res) => {
  const ctx = ctxOf(req);
  const body = proposalSchema.parse(req.body);
  const loan = await db.transaction(async (tx) => {
    const existing = await findLoan(ctx, Number(req.params.id) || 0, tx);
    if (existing.status !== 'proposed') throw rule('INVALID_STATE', 'Only a proposal that is not approved yet can be changed');
    const { _officeCode, ...values } = await proposalValues(tx, ctx, body, existing);
    void _officeCode;
    const [row] = await tx.update(loans).set({ ...values, updatedBy: ctx.userId, updatedAt: new Date() } as never).where(eq(loans.id, existing.id)).returning();
    return row as Loan;
  });
  res.json({ data: await one(loan) });
});
loansRouter.delete('/:id', canPropose, async (req, res) => {
  const ctx = ctxOf(req);
  const existing = await findLoan(ctx, Number(req.params.id) || 0);
  if (existing.status !== 'proposed' && existing.status !== 'rejected') throw rule('INVALID_STATE', 'Only a proposal that is not approved yet can be deleted');
  await db.delete(loans).where(eq(loans.id, existing.id));
  res.status(HTTP_NO_CONTENT).end();
});

loansRouter.post('/:id/approve', canApprove, auditAs('approve'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ approvedAmount: zMoney.optional() }).parse(req.body ?? {});
  const loan = await db.transaction(async (tx) => {
    const existing = await findLoan(ctx, Number(req.params.id) || 0, tx);
    if (existing.status !== 'proposed') throw rule('INVALID_STATE', 'This proposal is not waiting for approval');
    const day = await requireOpenDay(tx, existing.officeId);
    const approved = body.approvedAmount ?? existing.appliedAmount;
    if (D(approved).lte(0)) throw fieldError('approvedAmount', 'Approved amount is required');
    if (D(approved).gt(existing.appliedAmount)) throw rule('LIMIT_EXCEEDED', 'Approved amount cannot be more than the applied amount');
    if (!ctx.isSuperAdmin) {
      const ceilings = await tx.select().from(approvalCeilings).where(and(eq(approvalCeilings.orgId, ctx.orgId), eq(approvalCeilings.roleId, ctx.roleId)));
      const ceiling = ceilings.find((c) => c.productId === existing.productId) ?? ceilings.find((c) => c.productId === null);
      if (ceiling && D(approved).gt(ceiling.maxAmount)) throw rule('APPROVAL_CEILING', `Your approval ceiling is ${ceiling.maxAmount}`);
    }
    const [product] = await tx.select().from(products).where(eq(products.id, existing.productId));
    const quote = quoteLoan(product as typeof products.$inferSelect, approved);
    const [row] = await tx
      .update(loans)
      .set({
        status: 'approved', approvedAmount: approved, approveDate: day.businessDate, approvedBy: ctx.userId, loanInstallment: quote.loanInstallment,
        scInstallment: quote.scInstallment, scTotal: quote.scTotal, updatedBy: ctx.userId, updatedAt: new Date(),
      })
      .where(eq(loans.id, existing.id))
      .returning();
    return row as Loan;
  });
  res.json({ data: await one(loan) });
});
loansRouter.post('/:id/reject', requirePage(`${T}.loan-approvals-elegible`, `${T}.partial-disbursements`, `${T}.loan-disbursements`), async (req, res) => {
  const ctx = ctxOf(req);
  const existing = await findLoan(ctx, Number(req.params.id) || 0);
  if (!['proposed', 'approved'].includes(existing.status)) throw rule('INVALID_STATE', 'Only a loan that is not disbursed yet can be rejected');
  const [row] = await db.update(loans).set({ status: 'rejected', updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(loans.id, existing.id)).returning();
  res.json({ data: await one(row as Loan) });
});

const disburseSchema = z.object({
  amount: zMoney.optional(),
  transType: z.enum(['cash', 'bank', 'Cash', 'Bank']).optional().transform((v) => v?.toLowerCase()),
  bankAccountId: zOptId.optional(),
  bankName: zOptText.optional(),
  chequeNo: zOptText.optional(),
  chequeIssueDate: zOptDate.optional(),
  installmentStartDate: zDate.optional(),
  insuranceAmount: zMoney.optional(),
});

async function disburse(ctx: Ctx, id: number, body: z.infer<typeof disburseSchema>, partial: boolean): Promise<Loan> {
  return db.transaction(async (tx) => {
    const existing = await findLoan(ctx, id, tx);
    const day = await requireOpenDay(tx, existing.officeId);
    const firstTime = existing.status === 'approved';
    if (!firstTime && !(partial && existing.status === 'disbursed' && existing.disbursementType === 'partial')) throw rule('INVALID_STATE', 'This loan is not approved for disbursement');
    const remaining = D(existing.approvedAmount).minus(existing.principalAmount);
    let amount = remaining;
    if (partial) {
      if (existing.disbursementType !== 'partial') throw rule('INVALID_STATE', 'This loan is disbursed once at a time');
      amount = D(body.amount ?? 0);
      if (amount.lte(0)) throw fieldError('amount', 'Partial Amount is required');
      if (amount.gt(remaining)) throw rule('LIMIT_EXCEEDED', `Only ${m(remaining)} is left to disburse`);
    }
    if (amount.lte(0)) throw rule('LIMIT_EXCEEDED', 'This loan is already fully disbursed');
    const transType = body.transType ?? existing.transType;
    if (transType === 'bank' && !body.bankAccountId && !existing.bankAccountId) throw fieldError('bankAccountId', 'Bank Name is required for a bank disbursement');
    const [product] = await tx.select().from(products).where(eq(products.id, existing.productId));
    const prod = product as typeof products.$inferSelect;
    const principal = m(D(existing.principalAmount).plus(amount));
    const quote = quoteLoan(prod, principal);
    const insurance = firstTime ? (body.insuranceAmount ?? m(D(principal).mul(prod.insuranceItemRate).div(PERCENT))) : existing.insuranceAmount;
    const firstDue = firstTime ? (body.installmentStartDate ?? firstDueDate(prod, day.businessDate)) : (existing.installmentStartDate as string);
    const [row] = await tx
      .update(loans)
      .set({
        status: 'disbursed', principalAmount: principal, loanInstallment: quote.loanInstallment, scInstallment: quote.scInstallment, scTotal: quote.scTotal,
        disburseDate: existing.disburseDate ?? day.businessDate, installmentStartDate: firstDue, insuranceAmount: insurance, transType,
        bankAccountId: body.bankAccountId ?? existing.bankAccountId, bankName: body.bankName ?? existing.bankName, chequeNo: body.chequeNo ?? existing.chequeNo,
        chequeIssueDate: body.chequeIssueDate ?? existing.chequeIssueDate, updatedBy: ctx.userId, updatedAt: new Date(),
      })
      .where(eq(loans.id, existing.id))
      .returning();
    const loan = row as Loan;
    await buildSchedule(tx, loan, prod, firstDue);
    const [lastDue] = await tx.select({ d: sql<string>`max(${loanSchedules.dueDate})` }).from(loanSchedules).where(eq(loanSchedules.loanId, loan.id));
    await tx.update(loans).set({ expiryDate: lastDue?.d ?? null }).where(eq(loans.id, loan.id));
    await tx.insert(loanTransactions).values({
      orgId: loan.orgId, officeId: loan.officeId, centerId: loan.centerId, memberId: loan.memberId, loanId: loan.id, businessDate: day.businessDate,
      kind: firstTime && !partial ? 'disbursement' : 'partial_disbursement', principal: m(amount), total: m(amount), transType,
      bankAccountId: loan.bankAccountId, chequeNo: loan.chequeNo, source: 'process', employeeId: loan.employeeId, createdBy: ctx.userId, updatedBy: ctx.userId,
    });
    await markDayDirty(tx, day.id);
    return { ...loan, expiryDate: lastDue?.d ?? null };
  });
}
loansRouter.post('/:id/disburse', canDisburse, auditAs('disburse'), async (req, res) => {
  res.json({ data: await one(await disburse(ctxOf(req), Number(req.params.id) || 0, disburseSchema.parse(req.body ?? {}), false)) });
});
loansRouter.post('/:id/partial-disburse', canPartial, auditAs('disburse'), async (req, res) => {
  res.json({ data: await one(await disburse(ctxOf(req), Number(req.params.id) || 0, disburseSchema.parse(req.body ?? {}), true)) });
});
