import { and, asc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { Router } from 'express';
import { z } from 'zod';
import { db, type DbOrTx } from '../db/client.js';
import {
  centers, correctionLogs, groups, loans, memberAssetInfos, memberCategories, memberFamilyMembers, memberHouseInfos, memberLandInfos,
  memberLegacyDetails, memberOtherInfos, members, offices, passbookRegisters, passbookStocks, products, savingsAccounts,
} from '../db/schema/index.js';
import { openDay, requireOpenDay } from '../lib/businessDay.js';
import { today as calendarToday } from '../lib/dates.js';
import { recoverable } from './finance/loan.service.js';
import { ctxOf, type Ctx } from '../lib/context.js';
import { nextCounter } from '../lib/counters.js';
import { attach, buildCrud } from '../lib/crud.js';
import { fieldError, forbidden, notFound, rule } from '../lib/errors.js';
import { HTTP_CREATED, HTTP_NO_CONTENT } from '../lib/http.js';
import { likePattern } from '../lib/sql.js';
import { auditAs } from '../middleware/audit.js';
import { D, m } from '../lib/money.js';
import { autoSchema, zDate, zId, zMoney, zOptId, zOptText } from '../lib/zod.js';
import { requireAccess, requirePage } from '../middleware/auth.js';
import { fileUrls, saveFile, upload } from './files.js';

type Row = Record<string, unknown>;

// ---- small master resources -------------------------------------------------------------------------------
export const groupsCrud = buildCrud({
  table: groups,
  pageKeys: ['members.member-groups'],
  publicRead: true,
  scope: 'office',
  schema: autoSchema(groups, { required: ['formationDate'] }),
  search: ['code'],
  defaultSort: { key: 'code' },
  relations: { office: { fk: 'officeId', table: offices } },
});
export const categoriesCrud = buildCrud({ table: memberCategories, pageKeys: ['members.member-categories'], publicRead: true, schema: autoSchema(memberCategories), search: ['code', 'name'], defaultSort: { key: 'code' } });
export const stocksCrud = buildCrud({
  table: passbookStocks,
  pageKeys: ['members.member-passbook-stock'],
  publicRead: true,
  scope: 'office',
  schema: autoSchema(passbookStocks, { omit: ['lastIssueNo'] }),
  search: ['lotNo'],
  relations: { office: { fk: 'officeId', table: offices } },
  methods: ['list', 'get', 'create', 'update'],
});
export const registersCrud = buildCrud({
  table: passbookRegisters,
  pageKeys: ['members.memberpassbook', 'members.memberpassbookadmin'],
  scope: 'office',
  schema: autoSchema(passbookRegisters),
  dateColumn: 'issueDate',
  defaultSort: { key: 'issueDate', order: 'desc' },
  relations: {
    office: { fk: 'officeId', table: offices },
    center: { fk: 'centerId', table: centers },
    member: { fk: 'memberId', table: members },
    stock: { fk: 'stockId', table: passbookStocks, nameField: 'lotNo' },
  },
  filters: (q, ctx) => [q.q ? memberMatch(passbookRegisters.memberId, q.q, ctx) : undefined],
  beforeCreate: async (data, _ctx, tx) => {
    const [stock] = await tx.select().from(passbookStocks).where(eq(passbookStocks.id, data.stockId as number));
    if (!stock) throw fieldError('stockId', 'Lot not found');
    const no = data.passbookNo as number;
    if (no < stock.startingNo || no >= stock.startingNo + stock.qty) throw fieldError('passbookNo', `Pass book no must be between ${stock.startingNo} and ${stock.startingNo + stock.qty - 1}`);
    if (no > stock.lastIssueNo) await tx.update(passbookStocks).set({ lastIssueNo: no }).where(eq(passbookStocks.id, stock.id));
  },
});

/** Sub-select condition: the referenced member matches a code/name search. */
function memberMatch(memberIdCol: PgColumn, q: string, ctx: Ctx): SQL {
  const pattern = likePattern(q);
  return sql`${memberIdCol} in (select id from members where org_id = ${ctx.orgId} and (code ilike ${pattern} or name ilike ${pattern}))`;
}

// ---- members ----------------------------------------------------------------------------------------------
const ADDRESS_KEYS = ['countryId', 'divisionId', 'districtId', 'upazilaId', 'unionId', 'villageId', 'zipCode'] as const;
const FLAT_ADDRESS = (['pre', 'per'] as const).flatMap((p) => [...ADDRESS_KEYS.map((k) => `${p}${k[0]?.toUpperCase()}${k.slice(1)}`), `${p}Address`]);
const addressSchema = z.object({
  countryId: zOptId.optional(), divisionId: zOptId.optional(), districtId: zOptId.optional(), upazilaId: zOptId.optional(),
  unionId: zOptId.optional(), villageId: zOptId.optional(), zipCode: zOptText.optional(), details: zOptText.optional(),
});
const memberSchema = autoSchema(members, {
  omit: ['code', 'officeId', 'status', 'approvedAt', 'approvedBy', 'approvalDate', 'admissionFee', 'passbookFee', 'loanFormFee', 'releaseDate', 'joiningDate', 'sameAsPresent', ...FLAT_ADDRESS],
  required: ['fatherName', 'motherName', 'birthDate', 'gender', 'phone'],
}).extend({
  presentAddress: addressSchema.refine((a) => !!a.details, { path: ['details'], message: 'Required' }),
  permanentAddress: addressSchema.optional(),
  sameAsPresent: z.boolean().optional(),
});
const SEARCH_LIMIT = 20;
const MEMBER_SERIAL_DIGITS = 8;
const CORRECTION_FIELDS = ['centerId', 'name', 'preAddress', 'categoryId', 'gender', 'referenceName', 'nationalId', 'birthDate', 'joiningDate', 'phone'] as const;

/** API shape (nested `presentAddress` / `permanentAddress`) -> flat columns. */
const flatKey = (prefix: string, key: string): string => `${prefix}${key[0]?.toUpperCase()}${key.slice(1)}`;
const ADDRESS_PREFIXES = [['pre', 'presentAddress'], ['per', 'permanentAddress']] as const;
/** Every flat column that holds part of an address, e.g. `preDistrictId`, `perAddress`. */
const FLAT_ADDRESS_COLUMNS = new Set(ADDRESS_PREFIXES.flatMap(([prefix]) => [...ADDRESS_KEYS.map((k) => flatKey(prefix, k)), `${prefix}Address`]));

const flatAddress = (prefix: string, a: Row | undefined): Row =>
  a ? { ...Object.fromEntries(ADDRESS_KEYS.map((k) => [flatKey(prefix, k), a[k] ?? null])), [`${prefix}Address`]: a.details ?? null } : {};

function flattenAddresses(data: Row): Row {
  const { presentAddress, permanentAddress, ...rest } = data;
  return {
    ...rest,
    ...flatAddress('pre', presentAddress as Row | undefined),
    ...flatAddress('per', (data.sameAsPresent ? presentAddress : permanentAddress) as Row | undefined),
    ...(data.sameAsPresent !== undefined ? { sameAsPresent: !!data.sameAsPresent } : {}),
  };
}
function nestAddresses(row: Row): Row {
  const rest = Object.fromEntries(Object.entries(row).filter(([k]) => !FLAT_ADDRESS_COLUMNS.has(k)));
  const nested = Object.fromEntries(
    ADDRESS_PREFIXES.map(([prefix, key]) => [key, { ...Object.fromEntries(ADDRESS_KEYS.map((k) => [k, row[flatKey(prefix, k)] ?? null])), details: row[`${prefix}Address`] ?? null }]),
  );
  return { ...rest, ...nested };
}

const FEE_KEYS = ['admissionFee', 'passbookFee', 'loanFormFee'] as const;

/** Fees of each member category in the rows, so a pending member shows the fees its approval will propose. */
async function categoryFees(rows: Row[]): Promise<Map<number, Row>> {
  const ids = [...new Set(rows.filter((r) => r.status === 'pending' && r.categoryId).map((r) => Number(r.categoryId)))];
  if (!ids.length) return new Map();
  const cats = await db
    .select({ id: memberCategories.id, admissionFee: memberCategories.admissionFee, passbookFee: memberCategories.passbookFee, loanFormFee: memberCategories.loanFormFee })
    .from(memberCategories)
    .where(inArray(memberCategories.id, ids));
  return new Map(cats.map((c) => [c.id, c as Row]));
}

const feesOf = (row: Row, fees: Map<number, Row>): Row => {
  const cat = row.status === 'pending' ? fees.get(Number(row.categoryId)) : undefined;
  return cat ? Object.fromEntries(FEE_KEYS.map((k) => [k, cat[k] ?? row[k]])) : {};
};

async function presentMembers(rows: Row[]): Promise<Row[]> {
  const urls = await fileUrls(rows.flatMap((r) => [r.photoFileId, r.thumbFileId, r.signatureFileId] as Array<number | null>));
  const fees = await categoryFees(rows);
  return rows.map((r) => ({
    ...nestAddresses(r),
    ...feesOf(r, fees),
    photoUrl: urls.get(r.photoFileId as number) ?? null,
    thumbUrl: urls.get(r.thumbFileId as number) ?? null,
    signatureUrl: urls.get(r.signatureFileId as number) ?? null,
  }));
}

export const membersCrud = buildCrud({
  table: members,
  pageKeys: ['members.members', 'transactions.corrections-and-others.member-correction'],
  readOnlyPageKeys: ['members.only-members-info', 'members.member-approvals', 'members.member-details'],
  scope: 'office',
  schema: memberSchema,
  updateSchema: memberSchema.extend({ joiningDate: zDate.optional() }),
  search: ['code', 'oldCode', 'name', 'nationalId', 'smartCardNo', 'phone', 'fatherName', 'spouseName'],
  dateColumn: 'joiningDate',
  defaultSort: { key: 'code' },
  relations: {
    office: { fk: 'officeId', table: offices },
    center: { fk: 'centerId', table: centers },
    group: { fk: 'groupId', table: groups, fields: ['id', 'code'] },
    category: { fk: 'categoryId', table: memberCategories },
  },
  filters: (q) => [q.type ? eq(members.memberType, q.type) : undefined],
  present: (rows) => presentMembers(rows),
  beforeCreate: async (data, ctx, tx) => {
    const [center] = await tx.select().from(centers).where(and(eq(centers.id, data.centerId as number), inArray(centers.officeId, ctx.officeIds)));
    if (!center) throw fieldError('centerId', 'Samity not found');
    const day = await requireOpenDay(tx, center.officeId);
    const [office] = await tx.select().from(offices).where(eq(offices.id, center.officeId));
    const serial = await nextCounter(tx, ctx.orgId, `member:${center.officeId}`, 'code');
    const flat = flattenAddresses(data);
    return {
      ...flat, presentAddress: undefined, permanentAddress: undefined,
      officeId: center.officeId, code: `${(office as { code: string }).code}${String(serial).padStart(MEMBER_SERIAL_DIGITS, '0')}`, joiningDate: day.businessDate, status: 'pending',
    };
  },
  beforeUpdate: async (data, existing, ctx, tx) => {
    const flat = flattenAddresses(data);
    if (flat.centerId && flat.centerId !== existing.centerId) {
      const [center] = await tx.select().from(centers).where(and(eq(centers.id, flat.centerId as number), eq(centers.officeId, existing.officeId as number)));
      if (!center) throw fieldError('centerId', 'Samity must belong to the same office (use Member Transfer to move between offices)');
    }
    if (existing.status !== 'pending') {
      if (!ctx.permissions.has('transactions.corrections-and-others.member-correction') && !ctx.isSuperAdmin) {
        throw forbidden('An approved member can only be changed from Member Correction');
      }
      const changed = CORRECTION_FIELDS.filter((f) => flat[f] !== undefined && String(flat[f] ?? '') !== String(existing[f] ?? ''));
      if (changed.length) {
        const pick = (src: Row) => Object.fromEntries(CORRECTION_FIELDS.map((f) => [f, src[f] ?? null]));
        const day = await openDay(tx, existing.officeId as number);
        await tx.insert(correctionLogs).values({
          orgId: ctx.orgId, officeId: existing.officeId as number, userId: ctx.userId, kind: 'members', businessDate: day?.businessDate ?? null,
          refTable: 'members', refId: existing.id as number,
          before: { ...pick(existing), memberCode: existing.code }, after: { ...pick({ ...existing, ...flat }), memberCode: existing.code },
        });
      }
    }
    // A member waiting for approval keeps the joining date it was entered with.
    return { ...flat, presentAddress: undefined, permanentAddress: undefined, ...(existing.status === 'pending' ? { joiningDate: undefined } : {}) };
  },
  beforeDelete: (existing) => {
    if (existing.status !== 'pending' && existing.status !== 'rejected') throw rule('INVALID_STATE', 'Only a member that is not approved yet can be deleted');
  },
});

async function findMember(ctx: Ctx, id: number, tx: DbOrTx = db) {
  const [row] = await tx.select().from(members).where(and(eq(members.id, id), eq(members.orgId, ctx.orgId), inArray(members.officeId, ctx.officeIds)));
  if (!row) throw notFound('Member');
  return row;
}

export const membersRouter = Router();

// Autocomplete used by every transaction form.
membersRouter.get('/search', async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ q: z.string().trim().default(''), centerId: zId.optional(), status: z.string().default('active') }).parse(req.query);
  const pattern = likePattern(q.q);
  const rows = await db
    .select({ id: members.id, code: members.code, name: members.name, centerId: members.centerId, officeId: members.officeId, categoryId: members.categoryId, phone: members.phone, photoFileId: members.photoFileId, signatureFileId: members.signatureFileId })
    .from(members)
    .where(
      and(
        eq(members.orgId, ctx.orgId),
        inArray(members.officeId, ctx.officeIds),
        q.centerId ? eq(members.centerId, q.centerId) : undefined,
        q.status === 'any' ? undefined : eq(members.status, q.status),
        q.q ? or(ilike(members.code, pattern), ilike(members.name, pattern)) : undefined,
      ),
    )
    .orderBy(asc(members.code))
    .limit(SEARCH_LIMIT);
  const urls = await fileUrls(rows.flatMap((r) => [r.photoFileId, r.signatureFileId]));
  res.json({ data: rows.map(({ photoFileId, signatureFileId, ...r }) => ({ ...r, photoUrl: urls.get(photoFileId ?? 0) ?? null, signatureUrl: urls.get(signatureFileId ?? 0) ?? null })) });
});

// Loans and savings accounts of a member with balances ("Loan List" / "Saving List").
membersRouter.get('/:id/summary', async (req, res) => {
  const ctx = ctxOf(req);
  const member = await findMember(ctx, Number(req.params.id) || 0);
  const [presented] = await presentMembers(await attach([member as Row], { center: { fk: 'centerId', table: centers }, category: { fk: 'categoryId', table: memberCategories } }));
  const loanRows = await db.select().from(loans).where(and(eq(loans.memberId, member.id), inArray(loans.status, ['approved', 'disbursed']))).orderBy(asc(loans.id));
  const savingRows = await db.select().from(savingsAccounts).where(and(eq(savingsAccounts.memberId, member.id), eq(savingsAccounts.status, 'active'))).orderBy(asc(savingsAccounts.id));
  const withProduct = { product: { fk: 'productId', table: products as PgTable } };
  const day = await openDay(db, member.officeId);
  const due = await recoverable(db, loanRows.filter((l) => l.status === 'disbursed').map((l) => l.id), day?.businessDate ?? calendarToday());
  res.json({
    data: {
      member: presented,
      loans: (await attach(loanRows as Row[], withProduct)).map((l) => {
        const d = due.get(Number(l.id));
        return {
          ...l,
          principalBalance: m(D(l.principalAmount as string).minus(l.principalPaid as string)),
          scBalance: m(D(l.scTotal as string).minus(l.scPaid as string).minus(l.rebateAmount as string)),
          installmentNo: d?.installmentNo ?? l.installmentsPaid,
          dueLoan: m(d?.principal ?? 0),
          dueSc: m(d?.sc ?? 0),
          // No late-payment fine rule exists in the reference screens, so the fine due is always zero; finePaid holds what was taken.
          fine: m(0),
        };
      }),
      savingsAccounts: await attach(savingRows as Row[], withProduct),
    },
  });
});

// Approval queue actions.
const canApprove = requirePage('members.member-approvals');
const feesSchema = z.object({ admissionFee: zMoney.optional(), passBookFee: zMoney.optional(), passbookFee: zMoney.optional(), loanFormFee: zMoney.optional() });
membersRouter.post('/:id/approve', canApprove, auditAs('approve'), async (req, res) => {
  const ctx = ctxOf(req);
  const fees = feesSchema.parse(req.body ?? {});
  const id = Number((req.params as { id: string }).id) || 0;
  const row = await db.transaction(async (tx) => {
    const member = await findMember(ctx, id, tx);
    if (member.status !== 'pending') throw rule('INVALID_STATE', 'This member is not waiting for approval');
    const day = await requireOpenDay(tx, member.officeId);
    const [cat] = await tx.select().from(memberCategories).where(eq(memberCategories.id, member.categoryId));
    const [updated] = await tx
      .update(members)
      .set({
        status: 'active', approvedAt: new Date(), approvedBy: ctx.userId, approvalDate: day.businessDate,
        admissionFee: fees.admissionFee ?? cat?.admissionFee ?? '0', passbookFee: fees.passbookFee ?? fees.passBookFee ?? cat?.passbookFee ?? '0',
        loanFormFee: fees.loanFormFee ?? cat?.loanFormFee ?? '0',
        updatedAt: new Date(), updatedBy: ctx.userId,
      })
      .where(eq(members.id, member.id))
      .returning();
    return updated;
  });
  res.json({ data: row });
});
membersRouter.post('/:id/reject', canApprove, async (req, res) => {
  const ctx = ctxOf(req);
  const member = await findMember(ctx, Number((req.params as { id: string }).id) || 0);
  if (member.status !== 'pending') throw rule('INVALID_STATE', 'This member is not waiting for approval');
  const [updated] = await db.update(members).set({ status: 'rejected', updatedAt: new Date(), updatedBy: ctx.userId }).where(eq(members.id, member.id)).returning();
  res.json({ data: updated });
});

// Photo, thumb impression and signature.
const canEditMember = requirePage('members.members', 'transactions.corrections-and-others.member-correction');
const IMAGE_SLOTS = [['photo', 'photoFileId', 'member_photo'], ['thumb', 'thumbFileId', 'member_thumb'], ['signature', 'signatureFileId', 'signature']] as const;
IMAGE_SLOTS.forEach(([path, column, kind]) => {
  membersRouter.put(`/:id/${path}`, canEditMember, upload, async (req, res) => {
    const ctx = ctxOf(req);
    const member = await findMember(ctx, Number((req.params as { id: string }).id) || 0);
    const saved = await saveFile(ctx, req.file, kind, { table: 'members', id: member.id });
    await db.update(members).set({ [column]: saved.id, updatedAt: new Date(), updatedBy: ctx.userId }).where(eq(members.id, member.id));
    res.json({ data: { fileId: saved.id, url: saved.url } });
  });
});

// ---- Member Details (five panels) -------------------------------------------------------------------------
const details = Router({ mergeParams: true });
details.use(requireAccess(['members.member-details'], ['members.members']));
const memberIdOf = async (req: { params: unknown; ctx?: Ctx }): Promise<number> => (await findMember(req.ctx as Ctx, Number((req.params as { id: string }).id) || 0)).id;

const familySchema = autoSchema(memberFamilyMembers, { omit: ['memberId'] });
const panels = {
  house: { table: memberHouseInfos, schema: autoSchema(memberHouseInfos, { omit: ['memberId'] }) },
  land: { table: memberLandInfos, schema: autoSchema(memberLandInfos, { omit: ['memberId'] }) },
  asset: { table: memberAssetInfos, schema: autoSchema(memberAssetInfos, { omit: ['memberId'] }) },
  other: { table: memberOtherInfos, schema: autoSchema(memberOtherInfos, { omit: ['memberId'] }) },
} as const;

details.get('/', async (req, res) => {
  const memberId = await memberIdOf(req);
  const one = async (table: PgTable) => ((await db.select().from(table).where(eq((table as unknown as { memberId: PgColumn }).memberId, memberId)))[0] ?? null);
  const legacy = await db.select().from(memberLegacyDetails).where(eq(memberLegacyDetails.memberId, memberId));
  res.json({
    data: {
      familyMembers: await db.select().from(memberFamilyMembers).where(eq(memberFamilyMembers.memberId, memberId)).orderBy(asc(memberFamilyMembers.id)),
      house: await one(memberHouseInfos),
      land: await one(memberLandInfos),
      asset: await one(memberAssetInfos),
      other: await one(memberOtherInfos),
      legacy: Object.fromEntries(legacy.map((l) => [l.panel, l.data])),
    },
  });
});
details.get('/family-members', async (req, res) => {
  const memberId = await memberIdOf(req);
  res.json({ data: await db.select().from(memberFamilyMembers).where(eq(memberFamilyMembers.memberId, memberId)).orderBy(asc(memberFamilyMembers.id)) });
});
details.post('/family-members', async (req, res) => {
  const ctx = ctxOf(req);
  const memberId = await memberIdOf(req);
  const [row] = await db.insert(memberFamilyMembers).values({ ...(familySchema.parse(req.body) as Row), memberId, createdBy: ctx.userId } as never).returning();
  res.status(HTTP_CREATED).json({ data: row });
});
details.put('/family-members/:rowId', async (req, res) => {
  const ctx = ctxOf(req);
  const memberId = await memberIdOf(req);
  const [row] = await db
    .update(memberFamilyMembers)
    .set({ ...(familySchema.parse(req.body) as Row), updatedBy: ctx.userId, updatedAt: new Date() } as never)
    .where(and(eq(memberFamilyMembers.id, Number((req.params as { rowId: string }).rowId) || 0), eq(memberFamilyMembers.memberId, memberId)))
    .returning();
  if (!row) throw notFound();
  res.json({ data: row });
});
details.delete('/family-members/:rowId', async (req, res) => {
  const memberId = await memberIdOf(req);
  await db.delete(memberFamilyMembers).where(and(eq(memberFamilyMembers.id, Number((req.params as { rowId: string }).rowId) || 0), eq(memberFamilyMembers.memberId, memberId)));
  res.status(HTTP_NO_CONTENT).end();
});
Object.entries(panels).forEach(([name, panel]) => {
  details.put(`/${name}`, async (req, res) => {
    const ctx = ctxOf(req);
    const memberId = await memberIdOf(req);
    const values = panel.schema.parse(req.body) as Row;
    const [row] = await db
      .insert(panel.table)
      .values({ ...values, memberId, createdBy: ctx.userId, updatedBy: ctx.userId } as never)
      .onConflictDoUpdate({ target: (panel.table as unknown as { memberId: PgColumn }).memberId, set: { ...values, updatedBy: ctx.userId, updatedAt: new Date() } as never })
      .returning();
    res.json({ data: row });
  });
});
details.put('/legacy/:panel', async (req, res) => {
  const ctx = ctxOf(req);
  const memberId = await memberIdOf(req);
  const panel = z.enum(['family', 'home', 'land', 'asset']).parse((req.params as { panel: string }).panel);
  const data = z.record(z.string(), z.any()).parse(req.body);
  const [row] = await db
    .insert(memberLegacyDetails)
    .values({ memberId, panel, data, createdBy: ctx.userId })
    .onConflictDoUpdate({ target: [memberLegacyDetails.memberId, memberLegacyDetails.panel], set: { data, updatedBy: ctx.userId, updatedAt: new Date() } })
    .returning();
  res.json({ data: row });
});
membersRouter.use('/:id/details', details);

membersRouter.use(membersCrud.router());
