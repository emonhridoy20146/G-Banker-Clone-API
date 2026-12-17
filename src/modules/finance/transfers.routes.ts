import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db, type DbOrTx } from '../../db/client.js';
import {
  categoryTransfers, centers, disbursementTransfers, employeeHistory, employees, groups, loanSchedules, loanTransactions, loans, memberCategories, memberTransfers,
  members, offices, products, savingsAccounts, savingsTransactions,
} from '../../db/schema/index.js';
import { eachSeries, mapSeries } from '../../lib/async.js';
import { markDayDirty, requireOpenDay } from '../../lib/businessDay.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { nextCounter } from '../../lib/counters.js';
import { attach, parseListQuery, type Relation } from '../../lib/crud.js';
import { fieldError, forbidden, rule } from '../../lib/errors.js';
import { D, m } from '../../lib/money.js';
import { zDate, zId, zInt, zMoney, zOptDate, zOptId } from '../../lib/zod.js';
import { requirePage } from '../../middleware/auth.js';
import { applyPayment, buildSchedule, firstDueDate, nextLoanTerm, principalBalance, quoteLoan, scBalance, type Loan } from './loan.service.js';
import { centerInScope, HTTP_CREATED, likePattern, loanInScope, memberInScope, type Member, type Row } from './shared.js';

const MEMBER_SERIAL_DIGITS = 8;
const LOAN_SERIAL_DIGITS = 7;
const OPEN_LOAN_STATES = ['proposed', 'approved', 'disbursed'];
const page = (rows: Row[], lq: { page: number; pageSize: number }, total: number) => ({ data: rows, meta: { page: lq.page, pageSize: lq.pageSize, total } });
const officeCodeOf = async (tx: DbOrTx, officeId: number): Promise<string> => {
  const [office] = await tx.select({ code: offices.code }).from(offices).where(eq(offices.id, officeId));
  return office?.code ?? '';
};

// ---- Member transfer --------------------------------------------------------------------------------------------
export const memberTransfersRouter = Router();
memberTransfersRouter.use(requirePage('transfers.member-transfer', 'transactions.corrections-and-others.member-transfer-selected-office'));
const MEMBER_RELATIONS: Record<string, Relation> = {
  office: { fk: 'officeId', table: offices },
  center: { fk: 'centerId', table: centers },
  group: { fk: 'groupId', table: groups, nameField: 'code' },
};

/** Candidates: the active members of a samity (optionally one group), ready to be ticked and moved. */
memberTransfersRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const pattern = lq.q ? likePattern(lq.q) : undefined;
  const rows = await db
    .select()
    .from(members)
    .where(
      and(
        eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds), eq(members.status, 'active'),
        lq.raw.centerId ? eq(members.centerId, Number(lq.raw.centerId)) : undefined,
        lq.raw.groupId ? eq(members.groupId, Number(lq.raw.groupId)) : undefined,
        pattern ? or(ilike(members.code, pattern), ilike(members.name, pattern)) : undefined,
      ),
    )
    .orderBy(asc(members.code))
    .limit(lq.all ? Number.MAX_SAFE_INTEGER : lq.pageSize)
    .offset(lq.all ? 0 : (lq.page - 1) * lq.pageSize);
  const brief = rows.map((r) => ({ id: r.id, memberId: r.id, code: r.code, name: r.name, fatherName: r.fatherName, officeId: r.officeId, centerId: r.centerId, groupId: r.groupId, joiningDate: r.joiningDate }));
  res.json(page(await attach(brief as Row[], MEMBER_RELATIONS), lq, rows.length));
});

memberTransfersRouter.get('/history', async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const where = and(eq(memberTransfers.orgId, ctx.orgId), or(inArray(memberTransfers.fromOfficeId, ctx.officeIds), inArray(memberTransfers.toOfficeId, ctx.officeIds)));
  const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(memberTransfers).where(where);
  const rows = await db.select().from(memberTransfers).where(where).orderBy(desc(memberTransfers.transferDate), desc(memberTransfers.id)).limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  const withNames = await attach(rows as Row[], {
    member: { fk: 'memberId', table: members },
    fromOffice: { fk: 'fromOfficeId', table: offices },
    toOffice: { fk: 'toOfficeId', table: offices },
    fromCenter: { fk: 'fromCenterId', table: centers },
    toCenter: { fk: 'toCenterId', table: centers },
  });
  res.json(page(withNames, lq, count?.total ?? 0));
});

const memberTransferSchema = z.object({
  rows: z.array(z.object({ memberId: zId, newOfficeId: zOptId.optional(), newCenterId: zId, newGroupId: zOptId.optional() })).min(1, 'Select at least one member'),
});
type MemberMove = z.infer<typeof memberTransferSchema>['rows'][number];

async function moveMember(tx: DbOrTx, ctx: Ctx, move: MemberMove): Promise<Row> {
  const member = await memberInScope(ctx, move.memberId, tx);
  if (member.status !== 'active') throw rule('INVALID_STATE', `Member ${member.code} is not an active member`);
  const [target] = await tx.select().from(centers).where(and(eq(centers.id, move.newCenterId), eq(centers.orgId, ctx.orgId)));
  if (!target) throw fieldError('newCenterId', 'Samity not found');
  if (move.newOfficeId && move.newOfficeId !== target.officeId) throw fieldError('newCenterId', 'This samity does not belong to the selected office');
  if (target.id === member.centerId && (move.newGroupId ?? null) === member.groupId) throw rule('INVALID_STATE', `Member ${member.code} is already in this samity`);
  const day = await requireOpenDay(tx, member.officeId);
  const sameOffice = target.officeId === member.officeId;
  const code = sameOffice
    ? member.code
    : `${await officeCodeOf(tx, target.officeId)}${String(await nextCounter(tx, ctx.orgId, `member:${target.officeId}`, 'code')).padStart(MEMBER_SERIAL_DIGITS, '0')}`;
  const place = { officeId: target.officeId, centerId: target.id };
  await tx.update(members).set({ ...place, groupId: move.newGroupId ?? null, code, oldCode: sameOffice ? member.oldCode : member.code, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(members.id, member.id));
  // Running loans and savings follow the member; closed ones stay in the books of the old samity.
  await tx.update(loans).set({ ...place, employeeId: target.employeeId }).where(and(eq(loans.memberId, member.id), inArray(loans.status, OPEN_LOAN_STATES)));
  await tx.update(savingsAccounts).set(place).where(and(eq(savingsAccounts.memberId, member.id), eq(savingsAccounts.status, 'active')));
  const [row] = await tx
    .insert(memberTransfers)
    .values({
      orgId: ctx.orgId, memberId: member.id, fromOfficeId: member.officeId, fromCenterId: member.centerId, fromGroupId: member.groupId, toOfficeId: target.officeId,
      toCenterId: target.id, toGroupId: move.newGroupId ?? null, transferDate: day.businessDate, oldMemberCode: member.code, newMemberCode: code, createdBy: ctx.userId, updatedBy: ctx.userId,
    })
    .returning();
  return row as Row;
}

memberTransfersRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = memberTransferSchema.parse(req.body);
  const rows = await db.transaction((tx) => mapSeries(body.rows, (move) => moveMember(tx, ctx, move)));
  res.status(HTTP_CREATED).json({ data: rows, meta: { page: 1, pageSize: rows.length, total: rows.length } });
});

// ---- Employee transfer --------------------------------------------------------------------------------------------
export const employeeTransfersRouter = Router();
employeeTransfersRouter.use(requirePage('transfers.employee-transfer'));
const HISTORY_RELATIONS: Record<string, Relation> = { employee: { fk: 'employeeId', table: employees }, office: { fk: 'officeId', table: offices } };

employeeTransfersRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const where = and(eq(employeeHistory.orgId, ctx.orgId), lq.raw.employeeId ? eq(employeeHistory.employeeId, Number(lq.raw.employeeId)) : inArray(employeeHistory.officeId, ctx.officeIds));
  const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(employeeHistory).where(where);
  const rows = await db.select().from(employeeHistory).where(where).orderBy(desc(employeeHistory.joiningDate), desc(employeeHistory.id)).limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  res.json(page(await attach(rows as Row[], HISTORY_RELATIONS), lq, count?.total ?? 0));
});

const employeeTransferSchema = z.object({ employeeId: zId, newOfficeId: zId, releaseDate: zDate, joiningDate: zDate });
employeeTransfersRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = employeeTransferSchema.parse(req.body);
  if (body.joiningDate < body.releaseDate) throw fieldError('joiningDate', 'Joining date cannot be before the release date');
  const row = await db.transaction(async (tx) => {
    const [employee] = await tx.select().from(employees).where(and(eq(employees.id, body.employeeId), eq(employees.orgId, ctx.orgId)));
    if (!employee) throw fieldError('employeeId', 'Employee not found');
    if (!ctx.officeIds.includes(employee.officeId)) throw forbidden('This employee is outside your working area');
    const [office] = await tx.select().from(offices).where(and(eq(offices.id, body.newOfficeId), eq(offices.orgId, ctx.orgId)));
    if (!office) throw fieldError('newOfficeId', 'Office not found');
    if (office.id === employee.officeId) throw rule('INVALID_STATE', 'The employee already works in this office');
    const [assigned] = await tx.select({ n: sql<number>`count(*)::int` }).from(centers).where(and(eq(centers.employeeId, employee.id), eq(centers.status, 'active')));
    if (assigned?.n) throw rule('INVALID_STATE', `This employee is still the organizer of ${assigned.n} samity. Assign another employee to them first.`);
    const closed = await tx
      .update(employeeHistory)
      .set({ releaseDate: body.releaseDate, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(and(eq(employeeHistory.employeeId, employee.id), isNull(employeeHistory.releaseDate)))
      .returning();
    if (!closed.length) {
      await tx.insert(employeeHistory).values({ orgId: ctx.orgId, employeeId: employee.id, officeId: employee.officeId, joiningDate: employee.joiningDate ?? body.releaseDate, releaseDate: body.releaseDate, createdBy: ctx.userId, updatedBy: ctx.userId });
    }
    await tx.update(employees).set({ officeId: office.id, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(employees.id, employee.id));
    const [created] = await tx.insert(employeeHistory).values({ orgId: ctx.orgId, employeeId: employee.id, officeId: office.id, joiningDate: body.joiningDate, createdBy: ctx.userId, updatedBy: ctx.userId }).returning();
    return created as Row;
  });
  res.status(HTTP_CREATED).json({ data: (await attach([row], HISTORY_RELATIONS))[0] });
});

// ---- Disbursement transfer (move a running loan to another product) -------------------------------------------------
export const disbursementTransfersRouter = Router();
disbursementTransfersRouter.use(requirePage('transfers.disbursement-transfer'));
const LOAN_TRANSFER_RELATIONS: Record<string, Relation> = {
  office: { fk: 'officeId', table: offices },
  loan: { fk: 'loanId', table: loans, fields: ['id', 'loanNo', 'memberId'], nameField: 'loanNo' },
  newLoan: { fk: 'newLoanId', table: loans, fields: ['id', 'loanNo', 'memberId'], nameField: 'loanNo' },
  fromProduct: { fk: 'fromProductId', table: products },
  toProduct: { fk: 'toProductId', table: products },
};

disbursementTransfersRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const where = and(eq(disbursementTransfers.orgId, ctx.orgId), inArray(disbursementTransfers.officeId, ctx.officeIds));
  const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(disbursementTransfers).where(where);
  const rows = await db.select().from(disbursementTransfers).where(where).orderBy(desc(disbursementTransfers.transferDate), desc(disbursementTransfers.id)).limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  res.json(page(await attach(rows as Row[], LOAN_TRANSFER_RELATIONS), lq, count?.total ?? 0));
});

const loanTransferSchema = z.object({
  loanId: zId,
  trProductId: zId,
  purposeId: zOptId.optional(),
  duration: zInt.min(0).optional(),
  disburseDate: zOptDate.optional(),
  loanInstallment: zMoney.optional(),
  installmentStartDate: zOptDate.optional(),
  interestInstallment: zMoney.optional(),
});

disbursementTransfersRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = loanTransferSchema.parse(req.body);
  const row = await db.transaction(async (tx) => {
    const old = await loanInScope(ctx, body.loanId, tx);
    if (old.status !== 'disbursed') throw rule('INVALID_STATE', `Loan ${old.loanNo} is not an active loan`);
    const day = await requireOpenDay(tx, old.officeId);
    const [product] = await tx.select().from(products).where(and(eq(products.id, body.trProductId), eq(products.orgId, ctx.orgId)));
    if (!product || product.productType !== 'loan' || !product.isActive) throw fieldError('trProductId', 'Choose a loan product');
    if (product.id === old.productId) throw fieldError('trProductId', 'Choose a different product');
    const principal = m(principalBalance(old));
    const sc = m(scBalance(old));
    if (D(principal).lte(0)) throw rule('INVALID_STATE', 'This loan has no principal balance to transfer');

    // The old loan is settled without cash: principal moves to the new loan, the unearned service charge is dropped.
    await applyPayment(tx, old, { principal, serviceCharge: 0, rebate: sc, kind: 'transfer_out', source: 'process', transType: 'transfer', businessDate: day.businessDate, remarks: 'Disbursement transfer', userId: ctx.userId });

    const quote = quoteLoan(product, principal);
    const serial = await nextCounter(tx, ctx.orgId, `loan:${old.officeId}`, 'no');
    const firstDue = body.installmentStartDate ?? firstDueDate(product, day.businessDate);
    const [created] = await tx
      .insert(loans)
      .values({
        orgId: ctx.orgId, officeId: old.officeId, centerId: old.centerId, memberId: old.memberId, productId: product.id, investorId: old.investorId,
        purposeId: body.purposeId ?? old.purposeId, employeeId: old.employeeId, loanNo: `${await officeCodeOf(tx, old.officeId)}L${String(serial).padStart(LOAN_SERIAL_DIGITS, '0')}`,
        loanTerm: await nextLoanTerm(tx, old.memberId, product), frequencyMode: product.paymentFrequency, disbursementType: 'full', appliedAmount: principal,
        approvedAmount: principal, principalAmount: principal, scRate: product.scRate, duration: body.duration || quote.duration, loanInstallment: quote.loanInstallment,
        scInstallment: quote.scInstallment, scTotal: quote.scTotal, coApplicantName: old.coApplicantName, transType: 'transfer', status: 'disbursed',
        proposalDate: day.businessDate, approveDate: day.businessDate, approvedBy: ctx.userId, disburseDate: day.businessDate, installmentStartDate: firstDue,
        createdBy: ctx.userId, updatedBy: ctx.userId,
      })
      .returning();
    const loan = created as Loan;
    await buildSchedule(tx, loan, product, firstDue);
    const [lastDue] = await tx.select({ d: sql<string | null>`max(${loanSchedules.dueDate})` }).from(loanSchedules).where(eq(loanSchedules.loanId, loan.id));
    await tx.update(loans).set({ expiryDate: lastDue?.d ?? null }).where(eq(loans.id, loan.id));
    await tx.insert(loanTransactions).values({
      orgId: ctx.orgId, officeId: loan.officeId, centerId: loan.centerId, memberId: loan.memberId, loanId: loan.id, businessDate: day.businessDate, kind: 'transfer_in',
      principal, total: principal, transType: 'transfer', source: 'process', employeeId: loan.employeeId, remarks: `Transferred from ${old.loanNo}`, createdBy: ctx.userId, updatedBy: ctx.userId,
    });
    const [transfer] = await tx
      .insert(disbursementTransfers)
      .values({
        orgId: ctx.orgId, officeId: old.officeId, loanId: old.id, newLoanId: loan.id, fromProductId: old.productId, toProductId: product.id, transferDate: day.businessDate,
        principalBalance: principal, scBalance: sc, createdBy: ctx.userId, updatedBy: ctx.userId,
      })
      .returning();
    await markDayDirty(tx, day.id);
    return transfer as Row;
  });
  res.status(HTTP_CREATED).json({ data: (await attach([row], LOAN_TRANSFER_RELATIONS))[0] });
});

// ---- Member category transfer -----------------------------------------------------------------------------------
export const categoryTransfersRouter = Router();
categoryTransfersRouter.use(requirePage('transfers.membercategory-transfer'));
const CATEGORY_RELATIONS: Record<string, Relation> = {
  office: { fk: 'officeId', table: offices },
  center: { fk: 'centerId', table: centers },
  member: { fk: 'memberId', table: members },
  fromCategory: { fk: 'fromCategoryId', table: memberCategories },
  toCategory: { fk: 'toCategoryId', table: memberCategories },
  fromProduct: { fk: 'fromProductId', table: products },
  toProduct: { fk: 'toProductId', table: products },
};

categoryTransfersRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const lq = parseListQuery(req);
  const where = and(eq(categoryTransfers.orgId, ctx.orgId), inArray(categoryTransfers.officeId, ctx.officeIds), lq.raw.centerId ? eq(categoryTransfers.centerId, Number(lq.raw.centerId)) : undefined);
  const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(categoryTransfers).where(where);
  const rows = await db.select().from(categoryTransfers).where(where).orderBy(desc(categoryTransfers.transferDate), desc(categoryTransfers.id)).limit(lq.pageSize).offset((lq.page - 1) * lq.pageSize);
  res.json(page(await attach(rows as Row[], CATEGORY_RELATIONS), lq, count?.total ?? 0));
});

/** The savings product a category saves in (Setup > Member Categories), if one is set. */
const categoryProduct = async (tx: DbOrTx, orgId: number, productCode: string | null) => {
  if (!productCode) return undefined;
  const [product] = await tx.select().from(products).where(and(eq(products.orgId, orgId), eq(products.code, productCode)));
  return product;
};

async function moveCategorySavings(tx: DbOrTx, member: Member, fromProductId: number, toProductId: number): Promise<void> {
  const accounts = await tx.select().from(savingsAccounts).where(and(eq(savingsAccounts.memberId, member.id), eq(savingsAccounts.productId, fromProductId), eq(savingsAccounts.status, 'active')));
  const [last] = await tx.select({ n: sql<number>`coalesce(max(${savingsAccounts.accountNo}), 0)::int` }).from(savingsAccounts).where(and(eq(savingsAccounts.memberId, member.id), eq(savingsAccounts.productId, toProductId)));
  await eachSeries(accounts, (acc, index) => tx.update(savingsAccounts).set({ productId: toProductId, accountNo: (last?.n ?? 0) + index + 1 }).where(eq(savingsAccounts.id, acc.id)));
}

const categoryTransferSchema = z.object({ memberId: zId, toCategoryId: zId, toProductId: zOptId.optional() });
categoryTransfersRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  const body = categoryTransferSchema.parse(req.body);
  const row = await db.transaction(async (tx) => {
    const member = await memberInScope(ctx, body.memberId, tx);
    if (member.categoryId === body.toCategoryId) throw fieldError('toCategoryId', 'The member is already in this category');
    const categories = await tx.select().from(memberCategories).where(and(eq(memberCategories.orgId, ctx.orgId), inArray(memberCategories.id, [member.categoryId, body.toCategoryId])));
    const from = categories.find((c) => c.id === member.categoryId);
    const to = categories.find((c) => c.id === body.toCategoryId);
    if (!to) throw fieldError('toCategoryId', 'Category not found');
    const day = await requireOpenDay(tx, member.officeId);
    const fromProduct = await categoryProduct(tx, ctx.orgId, from?.savingsProductCode ?? null);
    const toProduct = body.toProductId ? { id: body.toProductId } : await categoryProduct(tx, ctx.orgId, to.savingsProductCode);
    const [saved] = await tx
      .select({ balance: sql<string>`coalesce(sum(${savingsAccounts.balance}), 0)` })
      .from(savingsAccounts)
      .where(and(eq(savingsAccounts.memberId, member.id), eq(savingsAccounts.status, 'active'), fromProduct ? eq(savingsAccounts.productId, fromProduct.id) : undefined));
    await tx.update(members).set({ categoryId: to.id, updatedBy: ctx.userId, updatedAt: new Date() }).where(eq(members.id, member.id));
    if (fromProduct && toProduct && fromProduct.id !== toProduct.id) await moveCategorySavings(tx, member, fromProduct.id, toProduct.id);
    const [created] = await tx
      .insert(categoryTransfers)
      .values({
        orgId: ctx.orgId, officeId: member.officeId, centerId: member.centerId, memberId: member.id, fromCategoryId: member.categoryId, toCategoryId: to.id,
        fromProductId: fromProduct?.id ?? null, toProductId: toProduct?.id ?? null, savingBalance: m(saved?.balance ?? 0), transferDate: day.businessDate,
        createdBy: ctx.userId, updatedBy: ctx.userId,
      })
      .returning();
    return created as Row;
  });
  res.status(HTTP_CREATED).json({ data: (await attach([row], CATEGORY_RELATIONS))[0] });
});


