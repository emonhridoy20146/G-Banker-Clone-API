import { index, pgTable, primaryKey, uniqueIndex } from 'drizzle-orm/pg-core';
import { audit, date, flag, id, integer, money, ref, text, ts } from './_helpers.js';
import { offices, organizations } from './core.js';
import { products } from './setup.js';

const org = () => ref('org_id').notNull().references(() => organizations.id);
const office = () => ref('office_id').notNull().references(() => offices.id);

export const accNotes = pgTable(
  'acc_notes',
  { id: id(), orgId: org(), noteNo: text('note_no').notNull(), name: text('name').notNull(), isActive: flag('is_active', true), ...audit() },
  (t) => [uniqueIndex('acc_notes_uq').on(t.orgId, t.noteNo)],
);

export const accCharts = pgTable(
  'acc_charts',
  {
    id: id(),
    orgId: org(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    level: integer('level').notNull(),
    parentId: ref('parent_id'),
    firstId: ref('first_id'),
    secondId: ref('second_id'),
    thirdId: ref('third_id'),
    fourthId: ref('fourth_id'),
    fifthId: ref('fifth_id'),
    isTransaction: flag('is_transaction', true),
    nature: text('nature'),
    module: text('module').notNull().default('accounting'),
    officeLevel: text('office_level').notNull().default('branch'),
    category: text('category'),
    noteId: ref('note_id').references(() => accNotes.id),
    isCash: flag('is_cash'),
    isBank: flag('is_bank'),
    isActive: flag('is_active', true),
    ...audit(),
  },
  (t) => [uniqueIndex('acc_charts_org_code_uq').on(t.orgId, t.code), index('acc_charts_parent_idx').on(t.parentId)],
);

export const vouchers = pgTable(
  'vouchers',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    voucherNo: text('voucher_no').notNull(),
    seq: integer('seq').notNull(),
    fiscalYear: integer('fiscal_year').notNull(),
    trxDate: date('trx_date').notNull(),
    voucherType: text('voucher_type').notNull().default('CA'),
    side: text('side').notNull().default('journal'),
    description: text('description'),
    reference: text('reference'),
    bankAccountId: ref('bank_account_id').references(() => accCharts.id),
    reconPurposeCode: text('recon_purpose_code'),
    isAuto: flag('is_auto'),
    sourceModule: text('source_module'),
    sourceRef: text('source_ref'),
    isPosted: flag('is_posted'),
    postedAt: ts('posted_at'),
    reconcileStatus: text('reconcile_status').notNull().default('none'),
    reconcileOfficeId: ref('reconcile_office_id').references(() => offices.id),
    totalDebit: money('total_debit'),
    totalCredit: money('total_credit'),
    ...audit(),
  },
  (t) => [uniqueIndex('vouchers_office_no_uq').on(t.officeId, t.voucherNo), index('vouchers_office_date_idx').on(t.officeId, t.trxDate)],
);

export const voucherLines = pgTable(
  'voucher_lines',
  {
    id: id(),
    voucherId: ref('voucher_id').notNull().references(() => vouchers.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    accountId: ref('account_id').notNull().references(() => accCharts.id),
    debit: money('debit'),
    credit: money('credit'),
    narration: text('narration'),
  },
  (t) => [index('voucher_lines_voucher_idx').on(t.voucherId), index('voucher_lines_account_idx').on(t.accountId)],
);

export const accLedgerBalances = pgTable(
  'acc_ledger_balances',
  {
    officeId: office(),
    accountId: ref('account_id').notNull().references(() => accCharts.id),
    businessDate: date('business_date').notNull(),
    debit: money('debit'),
    credit: money('credit'),
  },
  (t) => [primaryKey({ columns: [t.officeId, t.accountId, t.businessDate] }), index('acc_ledger_balances_date_idx').on(t.businessDate)],
);

export const budgets = pgTable('budgets', {
  id: id(),
  orgId: org(),
  officeId: office(),
  budgetType: text('budget_type').notNull().default('financial'),
  budgetYear: integer('budget_year').notNull(),
  budgetDate: date('budget_date'),
  accountId: ref('account_id').notNull().references(() => accCharts.id),
  amount: money('amount'),
  ...audit(),
});

export const budgetParticulars = pgTable('budget_particulars', { id: id(), orgId: org(), name: text('name').notNull(), ...audit() });

export const targetAchievements = pgTable('target_achievements', {
  id: id(),
  orgId: org(),
  officeId: office(),
  particularId: ref('particular_id').notNull().references(() => budgetParticulars.id),
  targetCurrentYear: money('target_current_year'),
  target: money('target'),
  targetDate: date('target_date'),
  productId: ref('product_id').references(() => products.id),
  ...audit(),
});

export const batchPostings = pgTable(
  'batch_postings',
  {
    id: id(),
    orgId: org(),
    batchFileDate: date('batch_file_date').notNull(),
    batchFileNo: text('batch_file_no').notNull(),
    trDate: date('tr_date').notNull(),
    officeId: office(),
    unitName: text('unit_name'),
    accountId: ref('account_id').notNull().references(() => accCharts.id),
    voucherType: text('voucher_type'),
    narration: text('narration'),
    credit: money('credit'),
    debit: money('debit'),
    isPosted: flag('is_posted'),
    voucherId: ref('voucher_id').references(() => vouchers.id, { onDelete: 'set null' }),
    ...audit(),
  },
  (t) => [index('batch_postings_file_idx').on(t.orgId, t.batchFileDate, t.batchFileNo)],
);
