import { index, pgTable, uniqueIndex } from 'drizzle-orm/pg-core';
import { audit, date, flag, id, int0, integer, money, rate, ref, text, ts } from './_helpers.js';
import { offices, organizations } from './core.js';
import { centers, employees, memberCategories, members, passbookRegisters } from './people.js';
import { investors, products, purposes } from './setup.js';
import { accCharts, vouchers } from './accounts.js';

const org = () => ref('org_id').notNull().references(() => organizations.id);
const office = () => ref('office_id').notNull().references(() => offices.id);
const center = () => ref('center_id').notNull().references(() => centers.id);
const member = () => ref('member_id').notNull().references(() => members.id);

// ----------------------------------------------------------------------------------------------- savings
export const savingsAccounts = pgTable(
  'savings_accounts',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    centerId: center(),
    memberId: member(),
    productId: ref('product_id').notNull().references(() => products.id),
    accountNo: integer('account_no').notNull(),
    openingDate: date('opening_date').notNull(),
    savingsInstallment: money('savings_installment'),
    interestRate: rate('interest_rate'),
    maturedDate: date('matured_date'),
    refEmployeeId: ref('ref_employee_id').references(() => employees.id),
    status: text('status').notNull().default('active'),
    closedDate: date('closed_date'),
    depositTotal: money('deposit_total'),
    withdrawalTotal: money('withdrawal_total'),
    interestTotal: money('interest_total'),
    monthlyInterest: money('monthly_interest'),
    penaltyTotal: money('penalty_total'),
    balance: money('balance'),
    lastTrxDate: date('last_trx_date'),
    ...audit(),
  },
  (t) => [
    uniqueIndex('savings_accounts_uq').on(t.memberId, t.productId, t.accountNo),
    index('savings_accounts_center_idx').on(t.centerId),
    index('savings_accounts_office_idx').on(t.officeId, t.status),
  ],
);

export const savingsNominees = pgTable(
  'savings_nominees',
  {
    id: id(),
    savingsAccountId: ref('savings_account_id').notNull().references(() => savingsAccounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    fatherName: text('father_name'),
    relation: text('relation'),
    address: text('address'),
    allocation: rate('allocation'),
    ...audit(),
  },
  (t) => [index('savings_nominees_account_idx').on(t.savingsAccountId)],
);

export const savingsTransactions = pgTable(
  'savings_transactions',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    centerId: center(),
    memberId: member(),
    savingsAccountId: ref('savings_account_id').notNull().references(() => savingsAccounts.id),
    businessDate: date('business_date').notNull(),
    kind: text('kind').notNull(),
    deposit: money('deposit'),
    withdrawal: money('withdrawal'),
    interest: money('interest'),
    penalty: money('penalty'),
    balanceAfter: money('balance_after'),
    transType: text('trans_type').notNull().default('cash'),
    bankAccountId: ref('bank_account_id').references(() => accCharts.id),
    chequeNo: text('cheque_no'),
    source: text('source').notNull().default('member'),
    employeeId: ref('employee_id').references(() => employees.id),
    isPosted: flag('is_posted'),
    voucherId: ref('voucher_id').references(() => vouchers.id, { onDelete: 'set null' }),
    reversesId: ref('reverses_id'),
    remarks: text('remarks'),
    ...audit(),
  },
  (t) => [
    index('savings_trx_office_date_idx').on(t.officeId, t.businessDate),
    index('savings_trx_account_idx').on(t.savingsAccountId, t.businessDate),
    index('savings_trx_member_idx').on(t.memberId),
  ],
);

// ------------------------------------------------------------------------------------------------- loans
export const loans = pgTable(
  'loans',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    centerId: center(),
    memberId: member(),
    productId: ref('product_id').notNull().references(() => products.id),
    investorId: ref('investor_id').references(() => investors.id),
    purposeId: ref('purpose_id').references(() => purposes.id),
    employeeId: ref('employee_id').references(() => employees.id),
    loanNo: text('loan_no').notNull(),
    loanTerm: integer('loan_term').notNull().default(1),
    frequencyMode: text('frequency_mode').notNull().default('W'),
    disbursementType: text('disbursement_type').notNull().default('full'),
    appliedAmount: money('applied_amount'),
    approvedAmount: money('approved_amount'),
    principalAmount: money('principal_amount'),
    scRate: rate('sc_rate'),
    duration: int0('duration'),
    loanInstallment: money('loan_installment'),
    scInstallment: money('sc_installment'),
    scTotal: money('sc_total'),
    insuranceAmount: money('insurance_amount'),
    coApplicantName: text('co_applicant_name'),
    passbookRegisterId: ref('passbook_register_id').references(() => passbookRegisters.id),
    transType: text('trans_type').notNull().default('cash'),
    bankAccountId: ref('bank_account_id').references(() => accCharts.id),
    bankName: text('bank_name'),
    bankBranch: text('bank_branch'),
    chequeNo: text('cheque_no'),
    chequeIssueDate: date('cheque_issue_date'),
    empSelfFullMale: int0('emp_self_full_male'),
    empSelfFullFemale: int0('emp_self_full_female'),
    empSelfPartMale: int0('emp_self_part_male'),
    empSelfPartFemale: int0('emp_self_part_female'),
    empWageFullMale: int0('emp_wage_full_male'),
    empWageFullFemale: int0('emp_wage_full_female'),
    empWagePartMale: int0('emp_wage_part_male'),
    empWagePartFemale: int0('emp_wage_part_female'),
    status: text('status').notNull().default('proposed'),
    proposalDate: date('proposal_date').notNull(),
    approveDate: date('approve_date'),
    approvedBy: ref('approved_by'),
    disburseDate: date('disburse_date'),
    installmentStartDate: date('installment_start_date'),
    expiryDate: date('expiry_date'),
    principalPaid: money('principal_paid'),
    scPaid: money('sc_paid'),
    finePaid: money('fine_paid'),
    rebateAmount: money('rebate_amount'),
    installmentsPaid: int0('installments_paid'),
    lastTrxDate: date('last_trx_date'),
    paidOffDate: date('paid_off_date'),
    ...audit(),
  },
  (t) => [
    uniqueIndex('loans_org_no_uq').on(t.orgId, t.loanNo),
    index('loans_member_idx').on(t.memberId),
    index('loans_center_idx').on(t.centerId, t.status),
    index('loans_office_status_idx').on(t.officeId, t.status),
  ],
);

export const loanSchedules = pgTable(
  'loan_schedules',
  {
    id: id(),
    loanId: ref('loan_id').notNull().references(() => loans.id, { onDelete: 'cascade' }),
    installmentNo: integer('installment_no').notNull(),
    dueDate: date('due_date').notNull(),
    principalDue: money('principal_due'),
    scDue: money('sc_due'),
    principalPaid: money('principal_paid'),
    scPaid: money('sc_paid'),
    paidDate: date('paid_date'),
  },
  (t) => [uniqueIndex('loan_schedules_uq').on(t.loanId, t.installmentNo), index('loan_schedules_due_idx').on(t.dueDate)],
);

export const loanTransactions = pgTable(
  'loan_transactions',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    centerId: center(),
    memberId: member(),
    loanId: ref('loan_id').notNull().references(() => loans.id),
    businessDate: date('business_date').notNull(),
    kind: text('kind').notNull(),
    principal: money('principal'),
    serviceCharge: money('service_charge'),
    fine: money('fine'),
    total: money('total'),
    installmentNo: integer('installment_no'),
    transType: text('trans_type').notNull().default('cash'),
    bankAccountId: ref('bank_account_id').references(() => accCharts.id),
    chequeNo: text('cheque_no'),
    source: text('source').notNull().default('member'),
    employeeId: ref('employee_id').references(() => employees.id),
    isPosted: flag('is_posted'),
    voucherId: ref('voucher_id').references(() => vouchers.id, { onDelete: 'set null' }),
    reversesId: ref('reverses_id'),
    remarks: text('remarks'),
    ...audit(),
  },
  (t) => [
    index('loan_trx_office_date_idx').on(t.officeId, t.businessDate),
    index('loan_trx_loan_idx').on(t.loanId, t.businessDate),
    index('loan_trx_member_idx').on(t.memberId),
  ],
);

export const writeOffs = pgTable('write_offs', {
  id: id(),
  orgId: org(),
  officeId: office(),
  centerId: center(),
  memberId: member(),
  loanId: ref('loan_id').notNull().unique().references(() => loans.id),
  declareDate: date('declare_date').notNull(),
  writeOffPrincipal: money('write_off_principal'),
  writeOffInterest: money('write_off_interest'),
  stage: text('stage').notNull().default('declared'),
  finalDate: date('final_date'),
  ...audit(),
});

export const miscellaneousEntries = pgTable(
  'miscellaneous_entries',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    centerId: center(),
    memberId: member(),
    productId: ref('product_id').references(() => products.id),
    entryDate: date('entry_date').notNull(),
    amount: money('amount'),
    remarks: text('remarks'),
    isPosted: flag('is_posted'),
    voucherId: ref('voucher_id').references(() => vouchers.id, { onDelete: 'set null' }),
    ...audit(),
  },
  (t) => [index('misc_entries_office_date_idx').on(t.officeId, t.entryDate)],
);

export const accountCloses = pgTable('account_closes', {
  id: id(),
  orgId: org(),
  officeId: office(),
  centerId: center(),
  memberId: member(),
  savingsAccountId: ref('savings_account_id').notNull().unique().references(() => savingsAccounts.id),
  transactionDate: date('transaction_date').notNull(),
  balance: money('balance'),
  ...audit(),
});

export const memberTransfers = pgTable(
  'member_transfers',
  {
    id: id(),
    orgId: org(),
    memberId: member(),
    fromOfficeId: ref('from_office_id').notNull().references(() => offices.id),
    fromCenterId: ref('from_center_id').notNull().references(() => centers.id),
    fromGroupId: ref('from_group_id'),
    toOfficeId: ref('to_office_id').notNull().references(() => offices.id),
    toCenterId: ref('to_center_id').notNull().references(() => centers.id),
    toGroupId: ref('to_group_id'),
    transferDate: date('transfer_date').notNull(),
    oldMemberCode: text('old_member_code'),
    newMemberCode: text('new_member_code'),
    ...audit(),
  },
  (t) => [index('member_transfers_member_idx').on(t.memberId)],
);

export const categoryTransfers = pgTable('category_transfers', {
  id: id(),
  orgId: org(),
  officeId: office(),
  centerId: center(),
  memberId: member(),
  fromCategoryId: ref('from_category_id').notNull().references(() => memberCategories.id),
  toCategoryId: ref('to_category_id').notNull().references(() => memberCategories.id),
  fromProductId: ref('from_product_id').references(() => products.id),
  toProductId: ref('to_product_id').references(() => products.id),
  savingBalance: money('saving_balance'),
  transferDate: date('transfer_date').notNull(),
  ...audit(),
});

export const disbursementTransfers = pgTable('disbursement_transfers', {
  id: id(),
  orgId: org(),
  officeId: office(),
  loanId: ref('loan_id').notNull().references(() => loans.id),
  newLoanId: ref('new_loan_id').notNull().references(() => loans.id),
  fromProductId: ref('from_product_id').notNull().references(() => products.id),
  toProductId: ref('to_product_id').notNull().references(() => products.id),
  transferDate: date('transfer_date').notNull(),
  principalBalance: money('principal_balance'),
  scBalance: money('sc_balance'),
  ...audit(),
});

// ----------------------------------------------------------------------------- business day & processes
export const businessDays = pgTable(
  'business_days',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    businessDate: date('business_date').notNull(),
    status: text('status').notNull().default('open'),
    startedAt: ts('started_at').notNull().defaultNow(),
    startedBy: ref('started_by'),
    endedAt: ts('ended_at'),
    endedBy: ref('ended_by'),
    autoVouchersAt: ts('auto_vouchers_at'),
    ledgerPostedAt: ts('ledger_posted_at'),
    ...audit(),
  },
  (t) => [uniqueIndex('business_days_uq').on(t.officeId, t.businessDate)],
);

export const periodClosings = pgTable(
  'period_closings',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    kind: text('kind').notNull(),
    periodEnd: date('period_end').notNull(),
    closedAt: ts('closed_at').notNull().defaultNow(),
    closedBy: ref('closed_by'),
  },
  (t) => [uniqueIndex('period_closings_uq').on(t.officeId, t.kind, t.periodEnd)],
);

/** Result of "Half Yearly Saving Interest" (calculation), posted later by "Add Half Yearly Saving Interest". */
export const savingsInterestCalcs = pgTable(
  'savings_interest_calcs',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    savingsAccountId: ref('savings_account_id').notNull().references(() => savingsAccounts.id, { onDelete: 'cascade' }),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    balance: money('balance'),
    interestRate: rate('interest_rate'),
    interest: money('interest'),
    isAdded: flag('is_added'),
    addedDate: date('added_date'),
    ...audit(),
  },
  (t) => [uniqueIndex('savings_interest_calcs_uq').on(t.savingsAccountId, t.periodEnd), index('savings_interest_calcs_office_idx').on(t.officeId, t.periodEnd)],
);
