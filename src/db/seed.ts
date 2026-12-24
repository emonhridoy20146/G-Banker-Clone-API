import { and, eq, isNull, sql } from 'drizzle-orm';
import { catalogPages } from '../catalog.js';
import { env } from '../config/env.js';
import { hashPassword } from '../lib/auth.js';
import { db as rootDb, pool } from './client.js';
import * as s from './schema/index.js';
import { ACCOUNT_EVENTS, CHART } from './seed-data/accounts.js';
import { BD_DIVISIONS } from './seed-data/geo.js';
import { BD_UPAZILAS } from './seed-data/upazilas.js';
import { LOOKUPS } from './seed-data/lookups.js';

export interface SeedOptions {
  /** Organisation code used at login. Default "MAIN" (the first organisation of an install). */
  orgCode?: string;
  orgName?: string;
  nameBn?: string | null;
  address?: string | null;
  appTitle?: string | null;
  /** Code and name of the level-1 head office. Default "100000" and "<name> (Consolidation)". */
  headOfficeCode?: string;
  headOfficeName?: string;
  adminFullName?: string;
  /** Also creates branch 0001 "Main Branch". Default: only for the default organisation. */
  starterBranch?: boolean;
  adminUsername?: string;
  adminPassword?: string;
  /** Adds a few products, a samity and a field officer so the app can be tried at once. */
  demo?: boolean;
}

const ROLE_RULES: Record<string, (key: string) => 'full' | 'readonly' | null> = {
  Administrator: () => 'full',
  Manager: (k) => (k.startsWith('security.') ? (k === 'security.change-password' || k === 'security.audit-trail' ? 'full' : null) : 'full'),
  Accountant: (k) =>
    /^(accounts|process|reports|audit-log)(\.|$)/.test(k) || k === 'security.change-password'
      ? 'full'
      : /^(setup|offices|members|opening-entries|transactions|transfers)\./.test(k)
        ? 'readonly'
        : null,
  FO: (k) =>
    /^(members\.(members|member-details|only-members-info|memberpassbook)|transactions\.(disbursements|collections)|opening-entries\.savings-account-opening)$/.test(k) ||
    k === 'security.change-password'
      ? 'full'
      : /^reports\.(ledger|daily|weekly)$/.test(k) || /^(offices\.samitys|members\.member-groups)$/.test(k)
        ? 'readonly'
        : null,
};

export async function seed(opts: SeedOptions = {}): Promise<{ orgId: number; adminUsername: string }> {
  // One transaction: a failed seed leaves no half-made organisation.
  return rootDb.transaction(async (db) => {
  const orgName = opts.orgName ?? env.SEED_ORG_NAME;
  const adminUsername = opts.adminUsername ?? env.SEED_ADMIN_USERNAME;
  const adminPassword = opts.adminPassword ?? env.SEED_ADMIN_PASSWORD;
  if (adminPassword.length < 8) throw new Error('SEED_ADMIN_PASSWORD must be at least 8 characters');

  // ---- permission catalog (global) ----
  for (const p of catalogPages) {
    const values = { key: p.key, menu: p.menu, parentKey: p.parentKey, name: p.name, depth: p.depth, route: p.route, sortOrder: p.sortOrder, inSidebar: p.inSidebar, reportSlug: p.reportSlug ?? null };
    await db.insert(s.pages).values(values).onConflictDoUpdate({ target: s.pages.key, set: values });
  }
  const pageRows = await db.select().from(s.pages);

  // ---- organisation ----
  const orgCode = opts.orgCode ?? 'MAIN';
  const [{ n: orgCount } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.organizations);
  let [org] = await db.select().from(s.organizations).where(eq(s.organizations.code, orgCode));
  const isFirstOrg = !org && orgCount === 0;
  if (!org) {
    [org] = await db
      .insert(s.organizations)
      .values({ code: orgCode, name: orgName, nameBn: opts.nameBn ?? null, address: opts.address ?? null, appTitle: opts.appTitle ?? env.APP_NAME })
      .returning();
  }
  const orgId = (org as { id: number }).id;

  // ---- geography ----
  let [bd] = await db.select().from(s.geoCountries).where(eq(s.geoCountries.code, 'BD'));
  if (!bd) {
    [bd] = await db.insert(s.geoCountries).values({ code: 'BD', name: 'Bangladesh', nameBn: 'বাংলাদেশ' }).returning();
    for (const [division, districts] of Object.entries(BD_DIVISIONS)) {
      const [div] = await db.insert(s.geoDivisions).values({ name: division, countryId: (bd as { id: number }).id }).returning();
      await db.insert(s.geoDistricts).values(districts.map((name) => ({ name, divisionId: (div as { id: number }).id })));
    }
  }

  // Upazilas are added to every district that has none yet, so older databases get them on the next seed.
  await db.execute(sql`
    insert into geo_upazilas (name, district_id)
    select u.name, d.id
    from jsonb_each(${JSON.stringify(BD_UPAZILAS)}::jsonb) as list(district, names)
    cross join lateral jsonb_array_elements_text(list.names) as u(name)
    join geo_districts d on d.name = list.district
    where not exists (select 1 from geo_upazilas x where x.district_id = d.id)`);

  // ---- lookups (system rows: org_id null) ----
  for (const [type, items] of Object.entries(LOOKUPS)) {
    for (const [i, [code, name, nameBn]] of items.entries()) {
      const [existing] = await db.select({ id: s.lookups.id }).from(s.lookups).where(and(isNull(s.lookups.orgId), eq(s.lookups.type, type), eq(s.lookups.code, code)));
      if (!existing) await db.insert(s.lookups).values({ type, code, name, nameBn: nameBn ?? null, sortOrder: i + 1 });
    }
  }

  // ---- master data ----
  const upsertCode = async <T extends { id: number }>(table: Parameters<typeof db.insert>[0], values: Record<string, unknown>): Promise<T> => {
    const t = table as unknown as { orgId: never; code: never };
    const [existing] = (await db.select().from(table as never).where(and(eq(t.orgId, orgId), eq(t.code, values.code as never)))) as T[];
    if (existing) return existing;
    const [row] = (await db.insert(table).values({ ...values, orgId } as never).returning()) as T[];
    return row as T;
  };

  const investorLoan = await upsertCode(s.investors, { code: '01', name: 'Loan Program' });
  await upsertCode(s.investors, { code: '02', name: 'Write-off Loan' });
  await upsertCode(s.investors, { code: '10', name: 'Saving Program' });
  for (const [code, name] of [['AM', 'Area Manager'], ['BM', 'Branch Manager'], ['AC', 'Accountant'], ['FO', 'Field Officer']] as const) {
    await upsertCode(s.designations, { code, name });
  }
  const category = await upsertCode(s.memberCategories, { code: '01.00', name: 'Rural Micro Credit', shortName: 'RMC', admissionFee: '20.00', passbookFee: '10.00', loanFormFee: '10.00' });
  await upsertCode(s.memberCategories, { code: '02.00', name: 'Micro Enterprise', shortName: 'ME', admissionFee: '50.00', passbookFee: '10.00', loanFormFee: '20.00' });

  // ---- offices: head (consolidation) > zone > area > branch ----
  const office = async (code: string, name: string, level: number, parent?: typeof s.offices.$inferSelect, extra: Record<string, unknown> = {}) => {
    const path: Record<string, number | null> = {
      firstLevelId: parent ? (parent.level === 1 ? parent.id : parent.firstLevelId) : null,
      secondLevelId: parent ? (parent.level === 2 ? parent.id : parent.secondLevelId) : null,
      thirdLevelId: parent ? (parent.level === 3 ? parent.id : parent.thirdLevelId) : null,
      fourthLevelId: null,
    };
    return upsertCode<typeof s.offices.$inferSelect>(s.offices, { code, name, level, parentId: parent?.id ?? null, ...path, investorId: investorLoan.id, ...extra });
  };
  const head = await office(opts.headOfficeCode ?? '100000', opts.headOfficeName ?? `${orgName} (Consolidation)`, 1, undefined, { isHeadOffice: true });
  const zone = await office('01', 'Zone 01', 2, head);
  const area = await office('101', 'Area 101', 3, zone);
  const branch = (opts.starterBranch ?? !opts.orgCode) ? await office('0001', 'Main Branch', 4, area, { operationStartDate: '2020-01-01' }) : undefined;
  await office('99999', 'Head Office', 4, area, { isHeadOffice: true });

  // ---- chart of accounts ----
  const accounts = new Map<string, typeof s.accCharts.$inferSelect>();
  for (const a of await db.select().from(s.accCharts).where(eq(s.accCharts.orgId, orgId))) accounts.set(a.code, a);
  const categoryOf: Record<string, string> = { '1': 'asset', '2': 'liability', '3': 'income', '4': 'expenditure' };
  for (const [code, name, parentCode, flags] of CHART) {
    if (accounts.has(code)) continue;
    const parent = parentCode ? accounts.get(parentCode) : undefined;
    const level = parent ? parent.level + 1 : 1;
    const pathIds = parent ? [parent.firstId, parent.secondId, parent.thirdId, parent.fourthId, parent.fifthId] : [null, null, null, null, null];
    const cat = categoryOf[code[0] as string] as string;
    const [row] = await db
      .insert(s.accCharts)
      .values({
        orgId, code, name, level, parentId: parent?.id ?? null,
        isTransaction: !flags?.group, nature: cat === 'asset' || cat === 'expenditure' ? 'debit' : 'credit',
        module: flags?.module ?? 'accounting', category: cat, isCash: !!flags?.cash, isBank: !!flags?.bank,
      })
      .returning();
    const created = row as typeof s.accCharts.$inferSelect;
    pathIds[level - 1] = created.id;
    const [withPath] = await db
      .update(s.accCharts)
      .set({ firstId: pathIds[0], secondId: pathIds[1], thirdId: pathIds[2], fourthId: pathIds[3], fifthId: pathIds[4] })
      .where(eq(s.accCharts.id, created.id))
      .returning();
    accounts.set(code, withPath as typeof s.accCharts.$inferSelect);
  }
  // every transaction account is usable by the seeded branches
  await db.execute(sql`
    insert into office_account_map (office_id, account_id)
    select o.id, a.id from offices o, acc_charts a
    where o.org_id = ${orgId} and a.org_id = ${orgId} and o.level = 4 and a.is_transaction
    on conflict do nothing`);
  for (const [event, [debit, credit]] of Object.entries(ACCOUNT_EVENTS)) {
    const [existing] = await db.select({ id: s.productAccountMap.id }).from(s.productAccountMap).where(and(eq(s.productAccountMap.orgId, orgId), isNull(s.productAccountMap.productId), eq(s.productAccountMap.event, event)));
    if (!existing) {
      await db.insert(s.productAccountMap).values({ orgId, event, debitAccountId: (accounts.get(debit) as { id: number }).id, creditAccountId: (accounts.get(credit) as { id: number }).id });
    }
  }

  // ---- roles, permissions, first user ----
  const roleIds = new Map<string, number>();
  for (const name of ['Super Admin', 'Administrator', 'Manager', 'Accountant', 'FO']) {
    let [role] = await db.select().from(s.roles).where(and(eq(s.roles.orgId, orgId), eq(s.roles.name, name)));
    const isNew = !role;
    if (!role) [role] = await db.insert(s.roles).values({ orgId, name, isSystem: true, isSuperAdmin: name === 'Super Admin' }).returning();
    const roleId = (role as { id: number }).id;
    roleIds.set(name, roleId);
    const ruleFn = ROLE_RULES[name];
    if (isNew && ruleFn) {
      const grants = pageRows.filter((p) => p.depth === 2).map((p) => ({ roleId, pageId: p.id, level: ruleFn(p.key) })).filter((g): g is { roleId: number; pageId: number; level: 'full' | 'readonly' } => !!g.level);
      if (grants.length) await db.insert(s.rolePermissions).values(grants).onConflictDoNothing();
    }
  }
  // all depth-2 pages are enabled for the organisation by default
  await db.insert(s.orgPages).values(pageRows.filter((p) => p.depth === 2).map((p) => ({ orgId, pageId: p.id }))).onConflictDoNothing();

  const [admin] = await db.select().from(s.users).where(and(eq(s.users.orgId, orgId), eq(s.users.username, adminUsername)));
  if (!admin) {
    await db.insert(s.users).values({
      orgId, username: adminUsername, fullName: opts.adminFullName ?? 'System Administrator', passwordHash: await hashPassword(adminPassword),
      roleId: roleIds.get('Super Admin') as number, isPlatformAdmin: isFirstOrg,
    });
  }

  await db.insert(s.settings).values([
    { orgId, key: 'holiday.weekly', value: [5] },
    { orgId, key: 'loan.allow_dual', value: false },
    { orgId, key: 'sms.rate', value: '0.00' },
    { orgId, key: 'help.links', value: { manual: null, reportTools: null, reportToolsManual: null, memberPortal: null, mobileApp: null } },
  ]).onConflictDoNothing();

  if (opts.demo && branch) {
    const product = async (v: Record<string, unknown>) => upsertCode(s.products, v);
    await product({ code: '01.01', name: 'Daily Loan (115 Days)', shortName: 'Daily Loan', productType: 'loan', scRate: '15', duration: 115, mainProductCode: '01.00', loanInstallmentFactor: '0.008800', scInstallmentFactor: '0.001200', minLimit: '1000', maxLimit: '5000000', scCalcMethod: 'F', paymentFrequency: 'D' });
    await product({ code: '02.01', name: 'Monthly Loan (1 Year)', shortName: 'Monthly Loan', productType: 'loan', scRate: '24', duration: 12, mainProductCode: '02.00', loanInstallmentFactor: '0.084000', scInstallmentFactor: '0.016000', minLimit: '1000', maxLimit: '5000000', scCalcMethod: 'F', paymentFrequency: 'M' });
    await product({ code: '03.01', name: 'Weekly Loan (46 Weeks)', shortName: 'Weekly Loan', productType: 'loan', scRate: '12.5', duration: 46, mainProductCode: '03.00', loanInstallmentFactor: '0.021740', scInstallmentFactor: '0.002720', minLimit: '1000', maxLimit: '500000', scCalcMethod: 'F', paymentFrequency: 'W' });
    await product({ code: '21.01', name: 'General Savings', shortName: 'GS', productType: 'savings', scRate: '6', mainProductCode: '21.00', savingsInstallment: '20', scCalcMethod: 'F', paymentFrequency: 'W' });
    await product({ code: '23.01', name: 'Monthly Saving Scheme', shortName: 'MSS', productType: 'savings', scRate: '10', duration: 60, mainProductCode: '23.00', savingsInstallment: '500', scCalcMethod: 'F', paymentFrequency: 'M' });
    await upsertCode(s.purposes, { code: '001', name: 'Grocery Shop' });
    await upsertCode(s.purposes, { code: '002', name: 'Land Purchase' });
    await upsertCode(s.purposes, { code: '003', name: 'Agriculture' });
    const [fo] = await db.select().from(s.designations).where(and(eq(s.designations.orgId, orgId), eq(s.designations.code, 'FO')));
    const employee = await upsertCode<{ id: number }>(s.employees, { code: '0001', officeId: branch.id, name: 'Demo Field Officer', designationId: fo?.id, gender: 'F', joiningDate: '2020-01-01', address: 'Main Branch' });
    const [center] = await db.select().from(s.centers).where(and(eq(s.centers.officeId, branch.id), eq(s.centers.code, '0001')));
    if (!center) {
      await db.insert(s.centers).values({ orgId, officeId: branch.id, code: '0001', name: 'Demo Samity', samityType: 'female', collectionType: 'R', employeeId: employee.id, collectionDay: 6, openingDate: '2020-01-01', categoryId: category.id });
      await db.insert(s.counters).values({ orgId, scope: `center:${branch.id}`, key: 'code', value: 1 }).onConflictDoNothing();
    }
    const [group] = await db.select().from(s.groups).where(and(eq(s.groups.officeId, branch.id), eq(s.groups.code, '01')));
    if (!group) await db.insert(s.groups).values({ orgId, officeId: branch.id, code: '01', formationDate: '2020-01-01' });
  }

  return { orgId, adminUsername };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed({ demo: process.argv.includes('--demo') })
    .then((r) => console.log(`Seed complete. Log in as "${r.adminUsername}" with SEED_ADMIN_PASSWORD and change the password.`))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
