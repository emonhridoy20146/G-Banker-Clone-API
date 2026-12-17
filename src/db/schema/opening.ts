import { pgTable } from 'drizzle-orm/pg-core';
import { audit, date, id, int0, money, ref, text } from './_helpers.js';
import { offices, organizations } from './core.js';
import { centers } from './people.js';
import { investors, products } from './setup.js';
import { accCharts } from './accounts.js';

const org = () => ref('org_id').notNull().references(() => organizations.id);
const office = () => ref('office_id').notNull().references(() => offices.id);

export const cumMis = pgTable('cum_mis', {
  id: id(),
  orgId: org(),
  officeId: office(),
  centerId: ref('center_id').references(() => centers.id),
  productId: ref('product_id').references(() => products.id),
  reportItem: text('report_item'),
  investorId: ref('investor_id').references(() => investors.id),
  gender: text('gender'),
  noOfLoanee: int0('no_of_loanee'),
  noOfLoan: int0('no_of_loan'),
  uptoDisbursement: money('upto_disbursement'),
  uptoRecovery: money('upto_recovery'),
  uptoAdmission: int0('upto_admission'),
  uptoDropout: int0('upto_dropout'),
  uptoFullyRepaid: int0('upto_fully_repaid'),
  uptoDeposit: money('upto_deposit'),
  uptoInterest: money('upto_interest'),
  uptoWithdrawal: money('upto_withdrawal'),
  writeOffLoan: money('write_off_loan'),
  writeOffInterest: money('write_off_interest'),
  misDate: date('mis_date').notNull(),
  ...audit(),
});

export const cumAis = pgTable('cum_ais', {
  id: id(),
  orgId: org(),
  officeId: office(),
  accountId: ref('account_id').notNull().references(() => accCharts.id),
  reconPurposeCode: text('recon_purpose_code'),
  voucherType: text('voucher_type').notNull().default('debit'),
  voucherNo: text('voucher_no'),
  reference: text('reference'),
  debit: money('debit'),
  credit: money('credit'),
  narration: text('narration'),
  aisDate: date('ais_date').notNull(),
  ...audit(),
});

export const mraWelfareActivities = pgTable('mra_welfare_activities', {
  id: id(),
  orgId: org(),
  officeId: office(),
  activityDate: date('activity_date').notNull(),
  activity: text('activity'),
  surplusMicrofinance: money('surplus_microfinance'),
  surplusOther: money('surplus_other'),
  ownFund: money('own_fund'),
  donation: money('donation'),
  otherSource: money('other_source'),
  areaCovered: text('area_covered'),
  noOfBeneficiaries: int0('no_of_beneficiaries'),
  duration: text('duration'),
  expenditure: money('expenditure'),
  surplusDeficit: money('surplus_deficit'),
  ...audit(),
});

export const mraRemittanceActivities = pgTable('mra_remittance_activities', {
  id: id(),
  orgId: org(),
  officeId: office(),
  noOfClient: int0('no_of_client'),
  remittedAmount: money('remitted_amount'),
  commission: money('commission'),
  linkedBank: text('linked_bank'),
  remark: text('remark'),
  transactionDate: date('transaction_date').notNull(),
  ...audit(),
});

export const mraTrainingSummaries = pgTable('mra_training_summaries', {
  id: id(),
  orgId: org(),
  officeId: office(),
  trainingType: text('training_type'),
  trainingDate: date('training_date').notNull(),
  noOfParticipants: int0('no_of_participants'),
  courseName: text('course_name'),
  costGeneralFund: money('cost_general_fund'),
  costMicroFinance: money('cost_micro_finance'),
  costDonation: money('cost_donation'),
  otherCostSource1: text('other_cost_source1'),
  costAmount1: money('cost_amount1'),
  otherCostSource2: text('other_cost_source2'),
  costAmount2: money('cost_amount2'),
  otherCostSource3: text('other_cost_source3'),
  costAmount3: money('cost_amount3'),
  ...audit(),
});

export const mraMfiInfos = pgTable('mra_mfi_infos', {
  id: id(),
  orgId: org(),
  mfiName: text('mfi_name').notNull(),
  licenseNo: text('license_no'),
  hoAddress: text('ho_address'),
  hoEmail: text('ho_email'),
  hoWebAddress: text('ho_web_address'),
  hoPhone: text('ho_phone'),
  ...audit(),
});
