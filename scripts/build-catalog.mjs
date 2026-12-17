// Builds catalog/pages.json, catalog/reports.json and docs/05-reports-catalog.md.
// The lists below are the single source of truth for the menu / permission catalog and the report catalog.
// Run: node scripts/build-catalog.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

// ---------------------------------------------------------------------------------------------------------
// Report parameter profiles
// ---------------------------------------------------------------------------------------------------------
const P = {
  office: { key: 'officeId', label: 'Office', type: 'select', source: 'offices', required: true },
  center: { key: 'centerId', label: 'Samity', type: 'select', source: 'centers', dependsOn: 'officeId' },
  member: { key: 'memberId', label: 'Member', type: 'autocomplete', source: 'members', dependsOn: 'centerId' },
  product: { key: 'productId', label: 'Product', type: 'select', source: 'products' },
  employee: { key: 'employeeId', label: 'Employee', type: 'select', source: 'employees', dependsOn: 'officeId' },
  date: { key: 'date', label: 'Date', type: 'date', required: true, default: 'businessDate' },
  dateFrom: { key: 'dateFrom', label: 'Date From', type: 'date', required: true, default: 'businessDate' },
  dateTo: { key: 'dateTo', label: 'Date To', type: 'date', required: true, default: 'businessDate' },
  year: { key: 'year', label: 'Year', type: 'year', required: true },
  month: { key: 'month', label: 'Month', type: 'month', required: true },
  halfYear: { key: 'halfYear', label: 'Half Year', type: 'select', options: ['January-June', 'July-December'], required: true },
  quarter: { key: 'quarter', label: 'Quarter', type: 'select', options: ['Q1', 'Q2', 'Q3', 'Q4'], required: true },
  zone: { key: 'zoneId', label: 'Zone Office', type: 'select', source: 'offices?level=2' },
  area: { key: 'areaId', label: 'Area Office', type: 'select', source: 'offices?level=3', dependsOn: 'zoneId' },
  officeOpt: { key: 'officeId', label: 'Office', type: 'select', source: 'offices?level=4', dependsOn: 'areaId' },
  headOffice: { key: 'headOfficeId', label: 'Head Office', type: 'readonly', source: 'offices?level=1' },
  accLevel: { key: 'accLevel', label: 'Acc Level', type: 'select', options: [1, 2, 3, 4, 5], required: true },
  account: { key: 'accountCode', label: 'Account Code', type: 'autocomplete', source: 'acc-charts' },
  exceptHead: { key: 'exceptHeadOffice', label: 'Except HeadOffice', type: 'checkbox' },
  exceptProject: { key: 'exceptProjectOffice', label: 'Except ProjectOffice', type: 'checkbox' },
  wise: { key: 'wise', label: '', type: 'radio', options: ['Zone Wise', 'Program/Project'] },
};
const HZAO = [P.headOffice, P.zone, P.area, P.officeOpt];
const profiles = {
  N: [],
  O: [P.office, P.date],
  OD: [P.office, P.dateFrom, P.dateTo],
  OM: [P.office, P.year, P.month],
  C: [P.office, P.center, P.date],
  CD: [P.office, P.center, P.dateFrom, P.dateTo],
  CP: [P.office, P.center, P.product, P.date],
  M: [P.office, P.center, { ...P.member, required: true }, P.product],
  MD: [P.office, P.center, { ...P.member, required: true }, P.dateFrom, P.dateTo],
  S: [P.office, P.employee, P.dateFrom, P.dateTo],
  H: [...HZAO, P.dateFrom, P.dateTo],
  HD: [...HZAO, P.date],
  HY: [...HZAO, P.year, P.halfYear],
  Q: [...HZAO, P.year, P.quarter],
};

// ---------------------------------------------------------------------------------------------------------
// Operational reports. "Name|profile". Names are exactly as in the reference menus.
// ---------------------------------------------------------------------------------------------------------
const reportGroups = {
  ledger: ['Ledger', [
    'Borrower Ledger|M', 'Repayment Schedule Report|M', 'WriteOff List|OD', 'Group Ledger (Loan)|CP',
    'Group Ledger (Savings)|CP', 'Borrower Loan Approval List|OD', 'Borrower Loan Ledger (Date Range)|MD',
    "Member's Savings Ledger(Date Range)|MD", 'Expire List Report|OD', 'Members Profile (By Option)|C',
    'Account Close Information|OD', 'Rebate List|OD', 'Advance Adjustment List (Previous)|C',
    'Monthly Savings (DPS) Info AccNoWise|C', 'Saving Withdrawal Memberwise|MD',
    'Savings Withdrawal (Member/Samity Wise)|CD', 'Loan Disburse|OD', 'Category Transfer Report|OD',
  ]],
  general: ['General', [
    'Loan Balance|C', 'Ratio Analysis Report|HD', 'Branch Wise At_a_Glance|HD', 'Member List for Waiting Loan|C',
    'PreWriteoff List(Report)|O', 'PreWriteoffOfficeWise List(Report)|HD', 'Recoverable Register (Day-wise)|CD',
    'Miscellaneous(MemberWise)|CD', 'Member TransferReport|OD', 'Saving Balance|C', 'Credit Score|M',
    'Loan & Savings Balance|C', 'FOWiseChangesReport|S', 'ChangesReport|OD', 'ProgramMISReport|OD',
    'OfficeWiseProgramMISReport|H', 'Get History|M', 'Correction Entry List|OD', 'Recoverable Report|CD',
    'Pending Disburse List|O', 'Office Dash Board|O', 'Recovery Report|OD', 'Working Log|OD',
    'Employee list Report|O', 'Samity List Report|O', 'Working Log Officewise|H',
  ]],
  daily: ['Daily', [
    'Daily Transaction Summary|O', 'Daily Recoverable And Recovery|C', 'DailyRecoverableReceipt|C',
    'Repayment Schedule|M', 'Loan & Savings Collection(Samity Wise-Staff)|S', 'Daily Saving Collection|C',
    'Paid Off List|OD', 'Member Loan & Savings Balance|C', 'Recoverable And Recovery Register|CD',
    'Member All Loan Information Report|M', 'Daily Loan Collection|C', 'Advance Adjustment List (Daily)|C',
    'Member List on Loan Collection|C', 'Zero Balance List|C', 'Post WriteOff History|OD',
    'Balance Comparative|O', 'Special Loan Collection Info|OD', 'Special Saving Collection Info|OD',
    'InActive Member List|C',
  ]],
  weekly: ['Weekly', [
    'Weekly Collections Sheet|C', 'Staff wise Loan & Savings Collection(Weekly)|S',
    'Samity wise Loan & Savings Collection (Weekly)|CD', 'Samity Wise Loan SC|CD',
  ]],
  monthly: ['Monthly', [
    'Monthly Statistical Report|OM', 'Monthly Project Statement|OM', "Member's Savings Interest Payable|C",
    'Balance Compare with Passbook(POMIS)|OM', 'Overdue Borrower List(New)|C', 'Month Wise Savings Interest Payable|OM',
    'Balance Compare Flat|OM', 'Overdue Borrower List(New)MPW|C', 'Loan Closing Summary|OM',
    'Monthly Saving Collection Sheet|C', 'Yearly Saving Closing|O', 'Monthly Savings (DPS) Info|C',
    'Loan & Savings Coll. Statement (Samity Wise)|CD', 'Loan & Savings Coll. Statement (Borrower Wise)|CD',
    'OrganizerWise Recovery Statement|S', 'Business Wise Loan Classification|O',
    'Monthly Collection Sheet Fortnightly|C', 'Loan & Savings Collection Sheet|C', 'Dual Loan Information|C',
    'Overdue Borrower List(All)|C', 'Overdue Borrower List(All)MPW|C', 'Monthly Installment Schedule Report|C',
    'Loan & Savings Collection Sheet_New|C', 'Loan & Savings Collection Sheet_WithCollection|C',
    'Loan & Savings Collection Sheet(Memberwise)|C', 'Daily Collection Sheet|C',
  ]],
  'mis-con': ['MIS(Con)', [
    'POMIS-1(Savings Statement)|H', 'POMIS-2(Loan Statements)|H', 'POMIS-2(Loan Statements)BR|H',
    'POMIS-2(Loan Statements Only main Product)|H', 'POMIS-2(PKSKNonPKSF)|H', 'POMIS-1(PKSKNonPKSF)|H',
    'POMIS-3(PKSKNonPKSF)|HD', 'Provision Consolidate|HD', 'POMIS-3(OverDueAgeing)|HD',
    'POMIS-3(OverDueAgeing_OverDueType)|HD', 'Staff Profile(Consolidate)|HD', 'POMIS-4(Income Expenditure)|H',
    'POMIS-5(Balance Sheet)|HD', 'POMIS-6(Receive Payment)|H', 'POMIS-5A(Note & WriteOff)|HD',
    'Quarterly Supplimentary Report-01|Q', 'Quarterly Supplimentary Report-02|Q',
    'Quarterly Supplimentary Report-03|Q', 'Head Ofice Consoledation Process|HD', 'Fund Management|H',
    'POMIS3 Employment Report|HD',
  ]],
  mra: ['MRA', [
    'MRA Report|HY', 'MRA Reports (New)|HY', 'Half Yearly Savings Statement (MRA MIS-3A)|HY', 'MRAMIS3B Report|HY',
    'Half Yearly Savings Statement (MRA MIS-3B)|HY', 'Half Yearly Loan Statement (MRA MIS-4A)|HY',
    'Half Yearly Loan Statement(MRA MIS-4B)|HY', 'MRACDB 03 Report|HY', 'Branch Wise Loan Information|HD',
    'Branch Wise Loan Information(Con)|HD',
  ]],
  pksf: ['PKSF', [
    'POMIS-1(Savings Statement)|H', 'Overdue Ageing(Disburse Date)|HD', 'POMIS-2(Loan Statements)|H',
    'Working Log Info|OD', 'POMIS-3(OverDueAgeing)|HD', 'POMIS-3(OverDueAgeing_DSK)|HD',
    'POMIS-4(Income Expenditure)|H', 'POMIS-5(Balance Sheet)|HD', 'POMIS-6(Receive Payment)|H',
    'POMIS-5A(Note & WriteOff)|HD', 'Provision Calculation|HD', 'POMIS Target Achivement|OM',
    'Staff Profile Report|HD', 'POMIS-3(OverDueAgeingOverdueType)|HD', 'Quarterly Supplymentary Report-01|Q',
    'Quarterly Supplymentary Report-02|Q', 'Quarterly Supplymentary Report-03|Q',
  ]],
  // Names that exist only in the Role Permission catalog (not in the visible menus) or behind page buttons.
  other: ['Other (permission catalog / page buttons)', [
    'Product List|N', 'Disbursement Register|OD', 'Loan Ledger|M', 'Saving Ledger|M', 'StaffWise SpecialSavings|S',
    'Loan Approval Report|OD', 'Weekly Monitoring Report|CD', 'Monthly Collections Sheet With savings|C',
    'Monthly Loan Collection Sheet|C', 'POMIS1HQ Consolidate Report|H', 'POMIS2HQ Consolidate Report|H',
    'Notes to Balance Sheet (DMF, POIMS-5A_1&2)|HD', 'Notes to Balance Sheet (Loan,POMIS-5A_4)|HD',
    'Overdue Classification|O', 'POMIS5A|HD', 'Term Deposit (Staff Wise)|S',
    'Loan & Savings Coll. Report (Borrower Wise)|CD', 'Loan & Savings Collection(Samity Wise)|CD',
    'Withdrawal Info|OD',
  ]],
};

// Accounting reports (Accounts > Account Reports). Parameters exactly as on the screens.
const d = P;
const accReports = [
  ['Vouchers', 'acc-vouchers', [{ key: 'dateFrom', label: 'TrxDate', type: 'date', required: true, default: 'businessDate' }, { key: 'dateTo', label: 'TrxDateTo', type: 'date', required: true, default: 'businessDate' }, { key: 'voucherType', label: 'Voucher Type', type: 'select', source: 'lookups/voucher-types' }, { key: 'voucherNo', label: 'Voucher No', type: 'select', source: 'vouchers' }, { key: 'viewAll', label: 'View All Voucher', type: 'checkbox' }], ['View']],
  ['AccountCodeWise Trial Balance', 'acc-code-trial-balance', [{ ...d.accLevel, label: 'Account Level' }, { ...d.account, label: 'AccountCode' }, d.dateFrom, d.dateTo], ['ViewOfficeWise', 'ViewAccountCodeWise']],
  ['General Ledger', 'acc-general-ledger', [...HZAO, d.dateFrom, d.dateTo, d.accLevel, d.account], ['View', 'Export']],
  ['Cash Book', 'acc-cash-book', [...HZAO, d.dateFrom, d.dateTo, d.accLevel], ['View', 'P_View']],
  ['Reconcile Report', 'acc-reconcile', [d.dateFrom, d.dateTo], ['View']],
  ['Cash At Bank', 'acc-cash-at-bank', [...HZAO, d.dateFrom, d.dateTo, d.accLevel], ['View']],
  ['Clean Cash Book', 'acc-clean-cash', [...HZAO, d.date, d.accLevel], ['View']],
  ['Trial Balance', 'acc-trial-balance', [...HZAO, d.dateFrom, d.dateTo, d.accLevel, d.exceptHead, d.exceptProject], ['View']],
  ['Trial Balance(Office)', 'acc-trial-balance-office', [d.office, d.dateFrom, d.dateTo, d.accLevel], ['View']],
  ['Trial Balance(Admin Cost)', 'acc-trial-balance-admin', [...HZAO, d.dateFrom, d.dateTo, d.accLevel, d.exceptHead], ['View']],
  ['Target Acheivement Report', 'acc-target-achievement', [...HZAO, d.year, d.month], ['View']],
  ['Receive Payment', 'acc-receive-payment', [d.headOffice, d.wise, d.zone, d.area, d.officeOpt, d.dateFrom, d.dateTo, d.accLevel, d.exceptHead, d.exceptProject], ['View']],
  ['Receive Payment(Office)', 'acc-receive-payment-office', [d.office, d.dateFrom, d.dateTo, d.accLevel], ['View']],
  ['Receive Payment(Admin Cost)', 'acc-receive-payment-admin', [...HZAO, d.dateFrom, d.dateTo, d.accLevel, d.exceptHead], ['View']],
  ['Income Expenditure', 'acc-income-expenditure', [d.headOffice, d.wise, d.zone, d.area, d.officeOpt, d.dateFrom, d.dateTo, d.accLevel, d.exceptHead, d.exceptProject], ['View']],
  ['Income Expenditure(Office)', 'acc-income-expenditure-office', [d.office, d.dateFrom, d.dateTo, d.accLevel], ['View']],
  ['Balance Sheet', 'acc-balance-sheet', [d.headOffice, d.wise, d.zone, d.area, d.officeOpt, d.dateTo, d.accLevel, d.exceptHead, d.exceptProject], ['View']],
  ['Balance Sheet(Office)', 'acc-balance-sheet-office', [d.office, d.dateTo, d.accLevel], ['View']],
  ['Budget Report', 'acc-budget', [...HZAO, d.dateFrom, d.dateTo], ['View']],
  ['Weekly Cash Flow', 'acc-weekly-cash-flow', [...HZAO, d.accLevel, { key: 'week', label: 'Week', type: 'select', source: 'lookups/weeks', required: true }], ['View']],
  ['Statement of Affairs', 'acc-statement-of-affairs', [...HZAO, d.dateFrom, d.dateTo, d.accLevel], ['View']],
  ['Closing Affairs', 'acc-closing-affairs', [...HZAO, d.dateFrom, d.dateTo, d.accLevel], ['View']],
  ['Product Interest', 'acc-product-interest', [...HZAO, d.accLevel, d.account, { key: 'interestRate', label: 'Interest Rate', type: 'number', default: 0 }, d.dateFrom, d.dateTo], ['View']],
  ['Note Reports', 'acc-notes', [...HZAO, d.dateTo, { key: 'noteId', label: 'Note', type: 'select', source: 'acc-notes' }], ['View']],
];

// Aliases: POMIS-4/5/6 are the accounting reports with another title.
const aliasOf = {
  'pomis-4-income-expenditure': 'acc-income-expenditure',
  'pomis-5-balance-sheet': 'acc-balance-sheet',
  'pomis-6-receive-payment': 'acc-receive-payment',
};

const reports = [];
const bySlug = new Map();
for (const [group, [groupLabel, items]] of Object.entries(reportGroups)) {
  items.forEach((item, i) => {
    const [name, profile] = item.split('|');
    const slug = slugify(name);
    let r = bySlug.get(slug);
    if (!r) {
      r = { slug, name, groups: [], params: profiles[profile], buttons: ['View'], inMenu: group !== 'other' };
      if (aliasOf[slug]) r.aliasOf = aliasOf[slug];
      bySlug.set(slug, r);
      reports.push(r);
    }
    r.groups.push({ group, label: groupLabel, sortOrder: i + 1 });
    if (group !== 'other') r.inMenu = true;
  });
}
accReports.forEach(([name, slug, params, buttons], i) => {
  reports.push({ slug, name, groups: [{ group: 'accounts', label: 'Account Reports', sortOrder: i + 1 }], params, buttons, inMenu: true });
});

// ---------------------------------------------------------------------------------------------------------
// Menu / permission catalog. [name, route, children?]  (route null = sub-menu or no screen)
// ---------------------------------------------------------------------------------------------------------
const rpt = (group) => reports.filter((r) => r.groups.some((g) => g.group === group))
  .sort((a, b) => a.groups.find((g) => g.group === group).sortOrder - b.groups.find((g) => g.group === group).sortOrder)
  .map((r) => [r.name, group === 'accounts' ? `/accounts/reports/${r.slug}` : `/reports/${group}/${r.slug}`, null, r.slug]);

const menus = [
  ['Home', '/', []],
  ['Setup', null, [
    ['Products', '/setup/products'], ['Investors', '/setup/investors'], ['Purposes', '/setup/purposes'],
    ['Holidays', '/setup/holidays-office'], ['Application Settings', '/setup/settings'], ['Schedulers', '/setup/schedulers'],
    ['FamilyGrace', '/setup/family-grace'], ['Time Setup', '/setup/time-setup'], ['Approve Ceilling', '/setup/approval-ceilings'],
    ['Product Mapping', '/setup/product-mapping'], ['Account Mapping', '/setup/account-mapping'],
    ['Designation', '/setup/designations'], ['Holiday(All Branch)', '/setup/holidays'],
  ]],
  ['Offices', null, [
    ['Offices', '/offices'], ['Samitys', '/offices/samities'], ['Samitys(Branch)', '/offices/samities-branch'],
    ['Employees', '/offices/employees'], ['Working Log Info', '/offices/working-area-logs'], ['Samity Add', '/offices/samities/new'],
  ]],
  ['Members', null, [
    ['Member Groups', '/members/groups'], ['Member PassBook Stock', '/members/passbook-stock'],
    ['Member Categories', '/members/categories'], ['MemberPassbook', '/members/passbooks'],
    ['MemberPassbookAdmin', '/members/passbooks-admin'], ['Members', '/members'], ['Member Approvals', '/members/approvals'],
    ['Member Details', '/members/details'], ['Only Members Info', '/members/info'],
  ]],
  ['Opening Entries', null, [
    ['Present Loan Details', '/opening/loans'], ['Present Savings Details', '/opening/savings'],
    ['Savings Account Opening', '/opening/savings-accounts'], ['Savings Installment Update', '/opening/savings-installments'],
    ['CUM Mis', '/opening/cum-mis'], ['CUM Ais', '/opening/cum-ais'],
    ['MRA Entry', null, [
      ['Welfare Activities', '/opening/mra/welfare'], ['Remittance Activities', '/opening/mra/remittance'],
      ['Training Summary', '/opening/mra/training'], ['MFI Info', '/opening/mra/mfi-info'],
    ]],
  ]],
  ['Transactions', null, [
    ['Loan Collections SMS', '/transactions/loan-collections-sms'],
    ['Disbursements', null, [
      ['Loan Proposal', '/transactions/loan-proposals'], ['Loan Approvals Elegible', '/transactions/loan-approvals'],
      ['Loan Disbursements', '/transactions/loan-disbursements'], ['Partial Disbursements', '/transactions/partial-disbursements'],
    ]],
    ['Collections', null, [
      ['Loan Collections', '/transactions/loan-collections'], ['Loan And Saving Collections', '/transactions/collections'],
      ['Special Loan Collections', '/transactions/special-loan-collections'],
      ['Special Loan Collections(Rebate)', '/transactions/special-loan-rebates'],
      ['Savings Collections', '/transactions/savings-collections'],
      ['Monthly Savings Collections', '/transactions/monthly-savings-collections'],
      ['Special Savings Collections', '/transactions/special-savings-collections'],
      ['Miscellaneous Entry', '/transactions/miscellaneous'],
      ['Daily Loan Collections', '/transactions/daily-loan-collections'],
      ['Daily Saving Collections', '/transactions/daily-saving-collections'],
    ]],
    ['Corrections & Others', null, [
      ['Loan Corrections', '/transactions/corrections/loan-installments'],
      ['Member Transfer(Selected Office)', '/transactions/corrections/member-transfer'],
      ['Savings Corrections', '/transactions/corrections/savings-installments'],
      ['WriteOff Declaration', '/transactions/write-offs'], ['WriteOff Declaration(New)', '/transactions/write-offs-final'],
      ['Close Accounts', '/transactions/account-closes'], ['Immature LTS', '/transactions/immature-lts'],
      ['Expire Info', '/transactions/expire-infos'], ['SavingsBankInterestUpdate', '/transactions/savings-interest-updates'],
      ['Disburse Corrections', '/transactions/corrections/disbursements'],
      ['Savings BankInterest Update(New)', '/transactions/savings-interest-sheet'],
      ['Accounting Correction', '/transactions/corrections/accounting'], ['Member Correction', '/transactions/corrections/members'],
      ['SavingSummaryCorrection', '/transactions/corrections/savings-accounts'],
      ['Saving Summary Correction List', '/transactions/corrections/savings-accounts/list'],
      ['Accounting Correction (Code Add)', '/transactions/corrections/accounting-add'],
    ]],
  ]],
  ['Transfers', null, [
    ['Member Transfer', '/transfers/members'], ['Employee Transfer', '/transfers/employees'],
    ['Disbursement Transfer', '/transfers/disbursements'], ['MemberCategory Transfer', '/transfers/member-categories'],
  ]],
  ['Reports', null, [
    ['Grid View', '/reports/grid-view'],
    ['Ledger', null, rpt('ledger')], ['General', null, rpt('general')], ['Daily', null, rpt('daily')],
    ['Weekly', null, rpt('weekly')], ['Monthly', null, rpt('monthly')], ['MIS(Con)', null, rpt('mis-con')],
    ['MRA', null, rpt('mra')], ['PKSF', null, rpt('pksf')],
  ]],
  ['Accounts', null, [
    ['Account Entries', null, [
      ['Chart Of Accounts', '/accounts/chart'], ['Voucher Entries', '/accounts/vouchers'],
      ['Reconcile Entries', '/accounts/reconcile'], ['Budget', '/accounts/budgets'], ['BatchPosting', '/accounts/batch-posting'],
      ['Note Entries', '/accounts/notes'], ['Budget Particular', '/accounts/budget-particulars'],
      ['Target Achievement', '/accounts/target-achievements'],
    ]],
    ['Account Reports', null, rpt('accounts')],
  ]],
  ['Process', null, [
    ['Post To Ledger', '/process/post-to-ledger'], ['Start Work Process', '/process/day-start'],
    ['Add Half Yearly Saving Interest', '/process/half-yearly-interest-add'], ['Manage Day Initial', '/process/day-initials'],
    ['Voucher Collections', '/process/auto-vouchers'], ['Complete Work Process', '/process/day-end'],
    ['LLP Voucher Process', '/process/llp-voucher'], ['Monthly Process', '/process/month-closing'],
    ['Year Closing', '/process/year-closing'], ['Half Yearly Saving Interest', '/process/half-yearly-interest'],
    ['Pre Year Closing', '/process/pre-year-closing'],
  ]],
  ['Security', null, [
    ['Organization Wise Page Permission', '/security/org-pages'], ['Security Permission', '/security/role-permissions'],
    ['User List', '/security/users'], ['Employee Office Mapping', '/security/employee-office-map'],
    ['Change Password', '/security/change-password'], ['Audit Trail', '/security/audit-trail'],
    ['SMS Config', '/security/sms-config'], ['SMS Loig', '/security/sms-log'], ['PNM Loig', '/security/payment-log'],
  ]],
  ['Help', null, [
    ['User Manual', null, [['Core Manual', '/help/manual'], ['Report Writing Tools', '/help/report-tools-manual']]],
    ['Utility', null, [['Report Writing Tools', '/help/report-tools'], ['Member Portal', '/help/member-portal']]],
    ['Mobile App Download', '/help/mobile-app'],
  ]],
  ['Select Office', '/select-office', []],
  ['Audit Log', null, [
    ['Accounts Log', '/audit-log/accounts'], ['Member Correc. Log', '/audit-log/members'],
    ['Disburse Correc. Log', '/audit-log/disbursements'], ['LoanInst. Correc. Log', '/audit-log/loan-installments'],
    ['SavingInsInst. Correc. Log', '/audit-log/savings-installments'],
  ]],
  ['SMS', null, [['Send SMS', '/sms/send'], ['Send SMS(Bulk)', '/sms/bulk'], ['SMS Report', '/sms/report']]],
];

// Pages that are in the permission catalog but NOT shown in the reference sidebar.
const hidden = new Set([
  'setup.holidays', 'setup.application-settings', 'setup.schedulers', 'setup.familygrace', 'setup.time-setup',
  'setup.approve-ceilling', 'setup.product-mapping', 'setup.designation', 'offices.samity-add',
  'opening-entries.present-loan-details', 'opening-entries.present-savings-details',
  'transactions.loan-collections-sms', 'transactions.collections.daily-loan-collections',
  'transactions.collections.daily-saving-collections',
  'transactions.corrections-and-others.saving-summary-correction-list', 'reports.grid-view',
  'process.pre-year-closing', 'select-office',
]);

const pages = [];
const walk = (items, menuName, parentKey, depth) => {
  items.forEach(([name, route, children, reportSlug], i) => {
    const key = parentKey ? `${parentKey}.${slugify(name)}` : slugify(name);
    const page = { key, name, menu: menuName ?? name, parentKey: parentKey ?? null, depth, route: route ?? null, sortOrder: i + 1, inSidebar: !hidden.has(key) };
    if (reportSlug) page.reportSlug = reportSlug;
    pages.push(page);
    if (children?.length) walk(children, menuName ?? name, key, depth + 1);
  });
};
walk(menus, null, null, 1);

const keys = pages.map((p) => p.key);
const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
if (dup.length) throw new Error(`duplicate page keys: ${dup.join(', ')}`);

mkdirSync(join(root, 'catalog'), { recursive: true });
writeFileSync(join(root, 'catalog/pages.json'), JSON.stringify(pages, null, 1) + '\n');
writeFileSync(join(root, 'catalog/reports.json'), JSON.stringify(reports, null, 1) + '\n');

// ---------------------------------------------------------------------------------------------------------
// docs/05-reports-catalog.md
// ---------------------------------------------------------------------------------------------------------
const pl = (ps) => (ps.length ? ps.map((p) => p.label || 'Zone Wise / Program-Project').join(', ') : '—');
let md = `# 05 · Reports Catalog

Generated by \`scripts/build-catalog.mjs\` — do not edit by hand. Machine-readable copy: \`catalog/reports.json\`.

Only the **names** of the operational reports are known from the reference (menu lists and the Role Permission
catalog); their layouts were not captured, except Product List, Disbursement Register, Daily Loan Collection,
Daily Saving Collection and Accounts Reconcile (see 02 §14). The parameters below are therefore our design:
they follow what each report needs and the parameter forms that *were* captured (accounting reports).
Every report is served by the same endpoints (\`GET /reports\`, \`POST /reports/{slug}/run\`, see 04 §9), so
adding a report is a backend-only change: the frontend renders the form from \`params\` and the result from
\`columns\` + \`rows\`. \`GET /reports\` tells which reports are implemented.

Totals: **${reports.length} reports** (${reports.filter((r) => r.groups[0].group !== 'accounts').length} operational, ${accReports.length} accounting).
`;
const groupOrder = [...Object.keys(reportGroups), 'accounts'];
for (const g of groupOrder) {
  const list = reports.filter((r) => r.groups.some((x) => x.group === g));
  const label = g === 'accounts' ? 'Account Reports (Accounts menu)' : reportGroups[g][0];
  md += `\n## ${label} — group \`${g}\` (${list.length})\n\n| # | Report name (as in the reference) | slug | Parameters |\n|---|---|---|---|\n`;
  list.forEach((r, i) => {
    const also = r.groups.filter((x) => x.group !== g).map((x) => x.group);
    md += `| ${i + 1} | ${r.name.replace(/\|/g, '\\|')}${also.length ? ` _(also in ${also.join(', ')})_` : ''}${r.aliasOf ? ` _(same data as \`${r.aliasOf}\`)_` : ''} | \`${r.slug}\` | ${pl(r.params)}${r.buttons.join() !== 'View' ? ` · buttons: ${r.buttons.join(', ')}` : ''} |\n`;
  });
}
writeFileSync(join(root, 'docs/05-reports-catalog.md'), md);
console.log(`pages: ${pages.length}, reports: ${reports.length}`);
