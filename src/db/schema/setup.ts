import { index, pgTable, primaryKey, unique, uniqueIndex } from 'drizzle-orm/pg-core';
import { audit, date, factor, flag, id, int0, money, rate, ref, text } from './_helpers.js';
import { offices, organizations } from './core.js';
import { accCharts } from './accounts.js';
import { roles } from './security.js';

const org = () => ref('org_id').notNull().references(() => organizations.id);

export const products = pgTable(
  'products',
  {
    id: id(),
    orgId: org(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    fullName: text('full_name'),
    shortName: text('short_name'),
    nameBn: text('name_bn'),
    productType: text('product_type').notNull().default('loan'),
    scRate: rate('sc_rate'),
    duration: int0('duration'),
    mainProductCode: text('main_product_code'),
    mainItemName: text('main_item_name'),
    loanInstallmentFactor: factor('loan_installment_factor'),
    scInstallmentFactor: factor('sc_installment_factor'),
    savingsInstallment: money('savings_installment'),
    minLimit: money('min_limit'),
    maxLimit: money('max_limit'),
    scCalcMethod: text('sc_calc_method').notNull().default('F'),
    paymentFrequency: text('payment_frequency').notNull().default('W'),
    insuranceItemCode: text('insurance_item_code'),
    insuranceItemRate: rate('insurance_item_rate'),
    gracePeriod: int0('grace_period'),
    subMainCategory: text('sub_main_category'),
    lateFeePercentage: rate('late_fee_percentage'),
    isActive: flag('is_active', true),
    ...audit(),
  },
  (t) => [uniqueIndex('products_org_code_uq').on(t.orgId, t.code)],
);

export const investors = pgTable(
  'investors',
  { id: id(), orgId: org(), code: text('code').notNull(), name: text('name').notNull(), ...audit() },
  (t) => [uniqueIndex('investors_org_code_uq').on(t.orgId, t.code)],
);

export const purposes = pgTable(
  'purposes',
  {
    id: id(),
    orgId: org(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    mainSector: text('main_sector'),
    mainSectorName: text('main_sector_name'),
    subSector: text('sub_sector'),
    subSectorName: text('sub_sector_name'),
    ...audit(),
  },
  (t) => [uniqueIndex('purposes_org_code_uq').on(t.orgId, t.code)],
);

export const holidays = pgTable(
  'holidays',
  {
    id: id(),
    orgId: org(),
    officeId: ref('office_id').references(() => offices.id),
    holidayType: text('holiday_type').notNull(),
    businessDate: date('business_date').notNull(),
    description: text('description'),
    ...audit(),
  },
  (t) => [unique('holidays_uq').on(t.orgId, t.officeId, t.businessDate).nullsNotDistinct()],
);

export const designations = pgTable(
  'designations',
  { id: id(), orgId: org(), code: text('code').notNull(), name: text('name').notNull(), ...audit() },
  (t) => [uniqueIndex('designations_org_code_uq').on(t.orgId, t.code)],
);

export const approvalCeilings = pgTable('approval_ceilings', {
  id: id(),
  orgId: org(),
  roleId: ref('role_id').notNull().references(() => roles.id),
  productId: ref('product_id').references(() => products.id),
  maxAmount: money('max_amount'),
  ...audit(),
});

export const productAccountMap = pgTable(
  'product_account_map',
  {
    id: id(),
    orgId: org(),
    productId: ref('product_id').references(() => products.id),
    event: text('event').notNull(),
    debitAccountId: ref('debit_account_id').notNull().references(() => accCharts.id),
    creditAccountId: ref('credit_account_id').notNull().references(() => accCharts.id),
    ...audit(),
  },
  (t) => [unique('product_account_map_uq').on(t.orgId, t.productId, t.event).nullsNotDistinct()],
);

export const officeAccountMap = pgTable(
  'office_account_map',
  {
    officeId: ref('office_id').notNull().references(() => offices.id),
    accountId: ref('account_id').notNull().references(() => accCharts.id),
    ...audit(),
  },
  (t) => [primaryKey({ columns: [t.officeId, t.accountId] }), index('office_account_map_account_idx').on(t.accountId)],
);
