import { sql, type SQL } from 'drizzle-orm';
import { LLP_CLASSES } from '../process/routes.js';
import { band, date, idList, money, num, optional, query, SL, table, text, type ReportBuilder, type ReportScope } from './engine.js';

const PERCENT = 100;

/** The usual filters of an operational report, ready to drop into SQL. */
const filters = (s: ReportScope) => ({
  offices: idList(s.officeIds),
  from: s.params.dateFrom ?? s.businessDate,
  to: s.params.dateTo ?? s.businessDate,
  on: s.params.date ?? s.businessDate,
  center: (column: SQL): SQL => optional(column, s.params.centerId),
  product: (column: SQL): SQL => optional(column, s.params.productId),
  member: (column: SQL): SQL => optional(column, s.params.memberId),
  employee: (column: SQL): SQL => optional(column, s.params.employeeId),
});

const MEMBER = [text('memberCode', 'Member Code'), text('memberName', 'Member Name')];
const SAMITY = text('samity', 'Samity');
const PARTY_SQL = sql`mb.code as "memberCode", mb.name as "memberName", c.code || ' - ' || c.name as samity`;
const LOAN_COLLECTION_KINDS = sql`('collection', 'special_collection', 'rebate', 'transfer_settlement')`;

// ---- masters -------------------------------------------------------------------------------------------------
const productList: ReportBuilder = async (s) =>
  table({
    serial: true,
    groupBy: 'type',
    columns: [SL, text('code', 'Product Code'), text('name', 'Product Name'), num('scRate', 'Interest Rate'), num('duration', 'Duration'), text('paymentFrequency', 'Payment Frequency'), money('minLimit', 'Min Limit', false), money('maxLimit', 'Max Limit', false)],
    rows: await query(sql`
      select initcap(product_type) || ' Products' as type, code, name, sc_rate as "scRate", duration, payment_frequency as "paymentFrequency", min_limit as "minLimit", max_limit as "maxLimit"
      from products where org_id = ${s.ctx.orgId} order by product_type, code`),
  });

const samityList: ReportBuilder = async (s) =>
  table({
    serial: true,
    columns: [SL, text('code', 'Samity Code'), text('name', 'Samity Name'), text('organizer', 'Organizer'), text('collectionDay', 'Collection Day'), date('openingDate', 'Opening Date'), num('members', 'Members', true), text('status', 'Status')],
    rows: await query(sql`
      select c.code, c.name, e.code || ' - ' || e.name as organizer, c.collection_day as "collectionDay", c.opening_date as "openingDate", c.status,
             (select count(*)::int from members mb where mb.center_id = c.id and mb.status = 'active') as members
      from centers c left join employees e on e.id = c.employee_id
      where c.office_id in (${filters(s).offices}) and c.center_type = 'samity' order by c.code`),
  });

const employeeList: ReportBuilder = async (s) =>
  table({
    serial: true,
    columns: [SL, text('code', 'Employee Code'), text('name', 'Employee Name'), text('designation', 'Designation'), text('phone', 'Mobile'), date('joiningDate', 'Joining Date'), num('samities', 'Samity', true), text('status', 'Status')],
    rows: await query(sql`
      select e.code, e.name, d.name as designation, e.phone, e.joining_date as "joiningDate", e.status,
             (select count(*)::int from centers c where c.employee_id = e.id and c.status = 'active') as samities
      from employees e left join designations d on d.id = e.designation_id
      where e.office_id in (${filters(s).offices}) order by e.code`),
  });

const workingLog: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true,
    columns: [
      SL, text('office', 'Office'), date('entryDate', 'Date'), text('workingArea', 'Working Area'), num('noOfUpazila', 'Upazila', true), num('noOfMunicipality', 'Municipality', true), num('noOfVillage', 'Village', true),
      band('self', 'Self Employment', [num('selfEmploymentMale', 'Male', true), num('selfEmploymentFemale', 'Female', true)]),
      band('paid', 'Paid Employment', [num('paidEmploymentMale', 'Male', true), num('paidEmploymentFemale', 'Female', true)]),
    ],
    rows: await query(sql`
      select o.code || ' - ' || o.name as office, w.entry_date as "entryDate", w.working_area as "workingArea", w.no_of_upazila as "noOfUpazila", w.no_of_municipality as "noOfMunicipality",
             w.no_of_village as "noOfVillage", w.self_employment_male as "selfEmploymentMale", w.self_employment_female as "selfEmploymentFemale",
             w.paid_employment_male as "paidEmploymentMale", w.paid_employment_female as "paidEmploymentFemale"
      from working_area_logs w join offices o on o.id = w.office_id
      where w.office_id in (${f.offices}) and w.entry_date between ${f.from} and ${f.to} order by o.code, w.entry_date`),
  });
};

// ---- loans ---------------------------------------------------------------------------------------------------
const LOAN_COLUMNS = [
  SL, ...MEMBER, SAMITY, text('loanNo', 'Loan No'), num('loanTerm', 'Loan Term'), date('disburseDate', 'Disburse Date'), money('principalAmount', 'Disburse Amount'), money('scTotal', 'Service Charge'),
  money('installment', 'Installment', false), num('duration', 'Duration'), text('purpose', 'Purpose'),
];
const loanRows = (s: ReportScope, where: SQL, order: SQL): Promise<Record<string, unknown>[]> =>
  query(sql`
    select 'Item Code: ' || p.code || ' - ' || p.name as product, ${PARTY_SQL}, l.loan_no as "loanNo", l.loan_term as "loanTerm", l.disburse_date as "disburseDate",
           l.proposal_date as "proposalDate", l.approve_date as "approveDate", l.paid_off_date as "paidOffDate", l.applied_amount as "appliedAmount", l.approved_amount as "approvedAmount",
           l.principal_amount as "principalAmount", l.sc_total as "scTotal", l.loan_installment + l.sc_installment as installment, l.duration, pu.name as purpose,
           l.principal_paid as "principalPaid", l.sc_paid as "scPaid", l.principal_amount - l.principal_paid as "principalBalance"
    from loans l join members mb on mb.id = l.member_id join centers c on c.id = l.center_id join products p on p.id = l.product_id left join purposes pu on pu.id = l.purpose_id
    where l.office_id in (${filters(s).offices}) ${filters(s).center(sql`l.center_id`)} ${filters(s).product(sql`l.product_id`)} and ${where}
    order by p.code, ${order}`);

const disbursementRegister: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({ serial: true, groupBy: 'product', groupTotalLabel: 'Item-wise Total', columns: LOAN_COLUMNS, rows: await loanRows(s, sql`l.disburse_date between ${f.from} and ${f.to}`, sql`l.disburse_date, mb.code`) });
};

const pendingDisburse: ReportBuilder = async (s) =>
  table({
    serial: true, groupBy: 'product', groupTotalLabel: 'Item-wise Total',
    columns: [SL, ...MEMBER, SAMITY, text('loanNo', 'Loan No'), date('approveDate', 'Approve Date'), money('appliedAmount', 'Applied Amount'), money('approvedAmount', 'Approved Amount'), text('purpose', 'Purpose')],
    rows: await loanRows(s, sql`l.status = 'approved'`, sql`l.approve_date, mb.code`),
  });

const loanApprovals: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true, groupBy: 'product', groupTotalLabel: 'Item-wise Total',
    columns: [SL, ...MEMBER, SAMITY, text('loanNo', 'Loan No'), date('proposalDate', 'Proposal Date'), date('approveDate', 'Approve Date'), money('appliedAmount', 'Applied Amount'), money('approvedAmount', 'Approved Amount'), text('purpose', 'Purpose')],
    rows: await loanRows(s, sql`l.approve_date between ${f.from} and ${f.to}`, sql`l.approve_date, mb.code`),
  });
};

const paidOffList: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true, groupBy: 'product', groupTotalLabel: 'Item-wise Total',
    columns: [SL, ...MEMBER, SAMITY, text('loanNo', 'Loan No'), date('disburseDate', 'Disburse Date'), date('paidOffDate', 'Paid Off Date'), money('principalAmount', 'Disburse Amount'), money('principalPaid', 'Principal Paid'), money('scPaid', 'Service Charge Paid')],
    rows: await loanRows(s, sql`l.status = 'paid_off' and l.paid_off_date between ${f.from} and ${f.to}`, sql`l.paid_off_date, mb.code`),
  });
};

/** Loan position on a date, rebuilt from the transactions up to that date. */
const loanBalanceRows = (s: ReportScope, extra: SQL = sql``): Promise<Record<string, unknown>[]> => {
  const f = filters(s);
  return query(sql`
    select * from (
      select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName", p.code as "productCode", l.loan_no as "loanNo", l.disburse_date as "disburseDate", l.id as loan_id,
             coalesce(sum(t.principal) filter (where t.kind in ('disbursement', 'partial_disbursement', 'transfer_in')), 0) as "principalAmount",
             coalesce(sum(t.principal) filter (where t.kind not in ('disbursement', 'partial_disbursement', 'transfer_in')), 0) as "principalPaid",
             coalesce(sum(t.service_charge), 0) as "scPaid", l.sc_total as "scTotal"
      from loans l join members mb on mb.id = l.member_id join centers c on c.id = l.center_id join products p on p.id = l.product_id
      join loan_transactions t on t.loan_id = l.id and t.business_date <= ${f.on}
      where l.office_id in (${f.offices}) ${f.center(sql`l.center_id`)} ${f.product(sql`l.product_id`)} ${extra}
      group by c.code, c.name, mb.code, mb.name, p.code, l.id) x
    order by samity, "memberCode", "loanNo"`);
};

const loanBalance: ReportBuilder = async (s) => {
  const rows = (await loanBalanceRows(s)).map((r) => ({ ...r, principalBalance: Number(r.principalAmount) - Number(r.principalPaid), scBalance: Math.max(0, Number(r.scTotal) - Number(r.scPaid)) }));
  return table({
    serial: true, groupBy: 'samity', groupTotalLabel: 'Samity Total',
    columns: [SL, ...MEMBER, text('productCode', 'Product'), text('loanNo', 'Loan No'), date('disburseDate', 'Disburse Date'), money('principalAmount', 'Disburse Amount'), money('principalPaid', 'Principal Paid'), money('principalBalance', 'Principal Balance'), money('scPaid', 'SC Paid'), money('scBalance', 'SC Balance')],
    rows: rows.filter((r) => r.principalBalance > 0),
  });
};

const overdueRows = (s: ReportScope): Promise<Record<string, unknown>[]> => {
  const f = filters(s);
  return query(sql`
    select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName", mb.phone, p.code as "productCode", l.loan_no as "loanNo", l.disburse_date as "disburseDate",
           l.expiry_date as "expiryDate", l.principal_amount as "principalAmount", l.principal_amount - l.principal_paid as "principalBalance",
           o.principal as "overduePrincipal", o.sc as "overdueSc", o.installments as "overdueInstallments", ${f.on}::date - o.first_due as "overdueDays"
    from loans l join members mb on mb.id = l.member_id join centers c on c.id = l.center_id join products p on p.id = l.product_id
    join lateral (
      select sum(sc.principal_due - sc.principal_paid) as principal, sum(sc.sc_due - sc.sc_paid) as sc, count(*)::int as installments, min(sc.due_date) as first_due
      from loan_schedules sc where sc.loan_id = l.id and sc.due_date < ${f.on} and (sc.principal_paid < sc.principal_due or sc.sc_paid < sc.sc_due)) o on o.installments > 0
    where l.office_id in (${f.offices}) ${f.center(sql`l.center_id`)} and l.status = 'disbursed'
    order by samity, "memberCode"`);
};

const overdueList: ReportBuilder = async (s) =>
  table({
    serial: true, groupBy: 'samity', groupTotalLabel: 'Samity Total',
    columns: [
      SL, ...MEMBER, text('phone', 'Mobile'), text('productCode', 'Product'), text('loanNo', 'Loan No'), date('disburseDate', 'Disburse Date'), date('expiryDate', 'Expiry Date'), money('principalAmount', 'Disburse Amount'),
      money('principalBalance', 'Loan Balance'), band('overdue', 'Overdue', [money('overduePrincipal', 'Principal'), money('overdueSc', 'Service Charge'), num('overdueInstallments', 'Installments'), num('overdueDays', 'Days')]),
    ],
    rows: await overdueRows(s),
  });

const overdueClassification: ReportBuilder = async (s) => {
  const rows = await overdueRows(s);
  const all = await loanBalanceRows(s, sql`and l.status = 'disbursed'`);
  const overdueLoans = new Map(rows.map((r) => [r.loanNo, Number(r.overdueDays)]));
  const classes = LLP_CLASSES.map((cls, index) => {
    const previousMax = index ? (LLP_CLASSES[index - 1]?.maxDays ?? 0) : -1;
    const mine = all.filter((l) => {
      const days = overdueLoans.get(l.loanNo) ?? 0;
      return days > previousMax && days <= cls.maxDays;
    });
    const outstanding = mine.reduce((a, l) => a + Number(l.principalAmount) - Number(l.principalPaid), 0);
    return { classification: cls.label, loans: mine.length, outstanding, rate: cls.rate, provision: (outstanding * cls.rate) / PERCENT };
  });
  return table({
    serial: true,
    columns: [SL, text('classification', 'Classification'), num('loans', 'No. of Loans', true), money('outstanding', 'Loan Outstanding'), num('rate', 'Provision Rate (%)'), money('provision', 'Required Provision')],
    rows: classes,
  });
};

const schedule: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    groupBy: 'loan', groupTotalLabel: 'Loan Total',
    columns: [num('installmentNo', 'Installment No'), date('dueDate', 'Installment Date'), money('principalDue', 'Principal'), money('scDue', 'Service Charge'), money('total', 'Total'), money('paid', 'Paid'), money('due', 'Due'), date('paidDate', 'Paid Date')],
    rows: await query(sql`
      select mb.code || ' - ' || mb.name || ' | ' || p.code || ' | Loan No: ' || l.loan_no || ' | Disburse: ' || l.principal_amount as loan, sc.installment_no as "installmentNo", sc.due_date as "dueDate",
             sc.principal_due as "principalDue", sc.sc_due as "scDue", sc.principal_due + sc.sc_due as total, sc.principal_paid + sc.sc_paid as paid,
             sc.principal_due + sc.sc_due - sc.principal_paid - sc.sc_paid as due, sc.paid_date as "paidDate"
      from loan_schedules sc join loans l on l.id = sc.loan_id join members mb on mb.id = l.member_id join products p on p.id = l.product_id
      where l.office_id in (${f.offices}) ${f.center(sql`l.center_id`)} ${f.member(sql`l.member_id`)} ${f.product(sql`l.product_id`)} and l.status in ('disbursed', 'paid_off')
      order by mb.code, l.id, sc.installment_no`),
  });
};

const loanLedger =
  (ranged: boolean): ReportBuilder =>
  async (s) => {
    const f = filters(s);
    const range = ranged ? sql` and t."trxDate" between ${f.from} and ${f.to}` : sql``;
    return table({
      groupBy: 'loan', groupTotalLabel: 'Loan Total',
      columns: [date('trxDate', 'Date'), text('particulars', 'Particulars'), num('installmentNo', 'Installment No'), money('disbursed', 'Disbursed'), money('principal', 'Principal Paid'), money('serviceCharge', 'Service Charge Paid'), money('fine', 'Fine'), money('balance', 'Loan Balance', false)],
      rows: await query(sql`
        select * from (
          select mb.code || ' - ' || mb.name || ' | ' || p.code || ' - ' || p.name || ' | Loan No: ' || l.loan_no as loan, t.business_date as "trxDate", initcap(replace(t.kind, '_', ' ')) as particulars,
                 t.installment_no as "installmentNo", t.id,
                 case when t.kind in ('disbursement', 'partial_disbursement', 'transfer_in') then t.principal else 0 end as disbursed,
                 case when t.kind in ('disbursement', 'partial_disbursement', 'transfer_in') then 0 else t.principal end as principal,
                 t.service_charge as "serviceCharge", t.fine,
                 sum(case when t.kind in ('disbursement', 'partial_disbursement', 'transfer_in') then t.principal else -t.principal end) over (partition by l.id order by t.business_date, t.id) as balance,
                 mb.code as member_code, l.id as loan_id
          from loan_transactions t join loans l on l.id = t.loan_id join members mb on mb.id = l.member_id join products p on p.id = l.product_id
          where l.office_id in (${f.offices}) ${f.center(sql`l.center_id`)} ${f.member(sql`l.member_id`)} ${f.product(sql`l.product_id`)}) t
        where true ${range} order by member_code, loan_id, "trxDate", id`),
    });
  };

// ---- collections ---------------------------------------------------------------------------------------------
const dailyLoanCollection =
  (ranged: boolean, kinds: SQL = LOAN_COLLECTION_KINDS): ReportBuilder =>
  async (s) => {
    const f = filters(s);
    const when = ranged ? sql`t.business_date between ${f.from} and ${f.to}` : sql`t.business_date = ${f.on}`;
    return table({
      serial: true, groupBy: 'product', groupTotalLabel: 'Item-wise Total',
      columns: [SL, date('trxDate', 'Date'), ...MEMBER, SAMITY, text('loanNo', 'Loan No'), num('installmentNo', 'Installment No'), band('installment', 'Installment', [money('principal', 'Loan'), money('serviceCharge', 'Service Charge')]), money('fine', 'Fine'), money('total', 'Total'), text('transType', 'Type')],
      rows: await query(sql`
        select 'Item Code: ' || p.code || ' - ' || p.name as product, t.business_date as "trxDate", ${PARTY_SQL}, l.loan_no as "loanNo", t.installment_no as "installmentNo", t.principal,
               t.service_charge as "serviceCharge", t.fine, t.total, initcap(t.trans_type) as "transType"
        from loan_transactions t join loans l on l.id = t.loan_id join members mb on mb.id = t.member_id join centers c on c.id = t.center_id join products p on p.id = l.product_id
        where t.office_id in (${f.offices}) ${f.center(sql`t.center_id`)} ${f.employee(sql`t.employee_id`)} and ${when} and t.kind in ${kinds}
        order by p.code, t.business_date, c.code, mb.code`),
      signatures: ['Accountant', 'Organizer'],
    });
  };

const dailySavingCollection =
  (ranged: boolean, extra: SQL = sql``): ReportBuilder =>
  async (s) => {
    const f = filters(s);
    const when = ranged ? sql`t.business_date between ${f.from} and ${f.to}` : sql`t.business_date = ${f.on}`;
    return table({
      serial: true, groupBy: 'product', groupTotalLabel: 'Item-wise Total',
      columns: [SL, date('trxDate', 'Date'), ...MEMBER, SAMITY, num('accountNo', 'Account No'), money('deposit', 'Deposit'), money('withdrawal', 'Withdrawal'), money('interest', 'Interest'), money('penalty', 'Penalty'), money('balanceAfter', 'Balance', false)],
      rows: await query(sql`
        select 'Item Code: ' || p.code || ' - ' || p.name as product, t.business_date as "trxDate", ${PARTY_SQL}, a.account_no as "accountNo", t.deposit, t.withdrawal, t.interest, t.penalty,
               t.balance_after as "balanceAfter"
        from savings_transactions t join savings_accounts a on a.id = t.savings_account_id join members mb on mb.id = t.member_id join centers c on c.id = t.center_id join products p on p.id = a.product_id
        where t.office_id in (${f.offices}) ${f.center(sql`t.center_id`)} ${f.member(sql`t.member_id`)} ${f.employee(sql`t.employee_id`)} and ${when} ${extra}
        order by p.code, t.business_date, c.code, mb.code`),
      signatures: ['Accountant', 'Organizer'],
    });
  };

const savingLedger =
  (ranged: boolean): ReportBuilder =>
  async (s) => {
    const f = filters(s);
    const range = ranged ? sql` and t.business_date between ${f.from} and ${f.to}` : sql``;
    return table({
      groupBy: 'account', groupTotalLabel: 'Account Total',
      columns: [date('trxDate', 'Date'), text('particulars', 'Particulars'), money('deposit', 'Deposit'), money('withdrawal', 'Withdrawal'), money('interest', 'Interest'), money('penalty', 'Penalty'), money('balanceAfter', 'Balance', false)],
      rows: await query(sql`
        select mb.code || ' - ' || mb.name || ' | ' || p.code || ' - ' || p.name || ' | Account No: ' || a.account_no as account, t.business_date as "trxDate",
               initcap(replace(t.kind, '_', ' ')) as particulars, t.deposit, t.withdrawal, t.interest, t.penalty, t.balance_after as "balanceAfter"
        from savings_transactions t join savings_accounts a on a.id = t.savings_account_id join members mb on mb.id = a.member_id join products p on p.id = a.product_id
        where a.office_id in (${f.offices}) ${f.center(sql`a.center_id`)} ${f.member(sql`a.member_id`)} ${f.product(sql`a.product_id`)} ${range}
        order by mb.code, a.id, t.business_date, t.id`),
    });
  };

const savingBalanceRows = (s: ReportScope, having: SQL = sql``): Promise<Record<string, unknown>[]> => {
  const f = filters(s);
  return query(sql`
    select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName", p.code as "productCode", a.account_no as "accountNo", a.opening_date as "openingDate",
           coalesce(sum(t.deposit), 0) as deposit, coalesce(sum(t.withdrawal), 0) as withdrawal, coalesce(sum(t.interest), 0) as interest, coalesce(sum(t.penalty), 0) as penalty,
           coalesce(sum(t.deposit + t.interest - t.withdrawal - t.penalty), 0) as balance
    from savings_accounts a join members mb on mb.id = a.member_id join centers c on c.id = a.center_id join products p on p.id = a.product_id
    left join savings_transactions t on t.savings_account_id = a.id and t.business_date <= ${f.on}
    where a.office_id in (${f.offices}) ${f.center(sql`a.center_id`)} ${f.product(sql`a.product_id`)} and a.opening_date <= ${f.on} and (a.closed_date is null or a.closed_date > ${f.on})
    group by c.code, c.name, mb.code, mb.name, p.code, a.id ${having}
    order by samity, "memberCode", "productCode"`);
};
const SAVING_BALANCE_COLUMNS = [SL, ...MEMBER, text('productCode', 'Product'), num('accountNo', 'Account No'), date('openingDate', 'Opening Date'), money('deposit', 'Deposit'), money('withdrawal', 'Withdrawal'), money('interest', 'Interest'), money('balance', 'Balance')];

const savingBalance: ReportBuilder = async (s) => table({ serial: true, groupBy: 'samity', groupTotalLabel: 'Samity Total', columns: SAVING_BALANCE_COLUMNS, rows: await savingBalanceRows(s) });
const zeroBalance: ReportBuilder = async (s) =>
  table({ serial: true, groupBy: 'samity', columns: SAVING_BALANCE_COLUMNS, rows: await savingBalanceRows(s, sql`having coalesce(sum(t.deposit + t.interest - t.withdrawal - t.penalty), 0) = 0`) });

const loanAndSavingsBalance: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true, groupBy: 'samity', groupTotalLabel: 'Samity Total',
    columns: [SL, ...MEMBER, money('disbursed', 'Disburse Amount'), money('loanBalance', 'Loan Balance'), money('savingsBalance', 'Savings Balance'), money('net', 'Net Balance')],
    rows: await query(sql`
      select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName", coalesce(lo.disbursed, 0) as disbursed, coalesce(lo.balance, 0) as "loanBalance",
             coalesce(sv.balance, 0) as "savingsBalance", coalesce(sv.balance, 0) - coalesce(lo.balance, 0) as net
      from members mb join centers c on c.id = mb.center_id
      left join lateral (
        select sum(case when t.kind in ('disbursement', 'partial_disbursement', 'transfer_in') then t.principal else 0 end) as disbursed,
               sum(case when t.kind in ('disbursement', 'partial_disbursement', 'transfer_in') then t.principal else -t.principal end) as balance
        from loan_transactions t where t.member_id = mb.id and t.business_date <= ${f.on}) lo on true
      left join lateral (select sum(t.deposit + t.interest - t.withdrawal - t.penalty) as balance from savings_transactions t where t.member_id = mb.id and t.business_date <= ${f.on}) sv on true
      where mb.office_id in (${f.offices}) ${f.center(sql`mb.center_id`)} and mb.status = 'active'
      order by samity, mb.code`),
  });
};

const collectionSheet: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true, groupBy: 'samity', groupTotalLabel: 'Samity Total',
    columns: [
      SL, ...MEMBER, text('productCode', 'Product'), text('loanNo', 'Loan No'), money('principalAmount', 'Disburse Amount'), money('principalBalance', 'Loan Balance'),
      band('recoverable', 'Recoverable', [money('dueLoan', 'Loan'), money('dueSc', 'Service Charge')]), money('savingsInstallment', 'Savings Installment'), money('savingsBalance', 'Savings Balance'),
      band('collection', 'Collection', [text('loanPaid', 'Loan'), text('scPaid', 'S. Charge'), text('savings', 'Savings')]), text('signature', 'Signature'),
    ],
    rows: await query(sql`
      select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName", p.code as "productCode", l.loan_no as "loanNo", l.principal_amount as "principalAmount",
             l.principal_amount - l.principal_paid as "principalBalance", coalesce(d.principal, 0) as "dueLoan", coalesce(d.sc, 0) as "dueSc",
             coalesce(sv.installment, 0) as "savingsInstallment", coalesce(sv.balance, 0) as "savingsBalance", '' as "loanPaid", '' as "scPaid", '' as savings, '' as signature
      from members mb join centers c on c.id = mb.center_id
      left join loans l on l.member_id = mb.id and l.status = 'disbursed'
      left join products p on p.id = l.product_id
      left join lateral (select sum(sc.principal_due - sc.principal_paid) as principal, sum(sc.sc_due - sc.sc_paid) as sc from loan_schedules sc where sc.loan_id = l.id and sc.due_date <= ${f.on}) d on true
      left join lateral (select sum(a.savings_installment) as installment, sum(a.balance) as balance from savings_accounts a where a.member_id = mb.id and a.status = 'active') sv on true
      where mb.office_id in (${f.offices}) ${f.center(sql`mb.center_id`)} and mb.status = 'active'
      order by samity, mb.code, l.id`),
    signatures: ['Organizer', 'Accountant', 'Branch Manager'],
  });
};

const recoverableAndRecovery =
  (ranged: boolean): ReportBuilder =>
  async (s) => {
    const f = filters(s);
    const from = ranged ? f.from : f.on;
    const to = ranged ? f.to : f.on;
    return table({
      serial: true,
      columns: [
        SL, text('samity', 'Samity'), text('organizer', 'Organizer'), band('recoverable', 'Recoverable', [money('duePrincipal', 'Loan'), money('dueSc', 'Service Charge')]),
        band('recovery', 'Recovery', [money('paidPrincipal', 'Loan'), money('paidSc', 'Service Charge')]), money('savingsDeposit', 'Savings Deposit'), money('savingsWithdrawal', 'Savings Withdrawal'),
      ],
      rows: await query(sql`
        select c.code || ' - ' || c.name as samity, e.name as organizer,
          (select coalesce(sum(sc.principal_due), 0) from loan_schedules sc join loans l on l.id = sc.loan_id where l.center_id = c.id and sc.due_date between ${from} and ${to}) as "duePrincipal",
          (select coalesce(sum(sc.sc_due), 0) from loan_schedules sc join loans l on l.id = sc.loan_id where l.center_id = c.id and sc.due_date between ${from} and ${to}) as "dueSc",
          (select coalesce(sum(t.principal), 0) from loan_transactions t where t.center_id = c.id and t.business_date between ${from} and ${to} and t.kind in ${LOAN_COLLECTION_KINDS}) as "paidPrincipal",
          (select coalesce(sum(t.service_charge), 0) from loan_transactions t where t.center_id = c.id and t.business_date between ${from} and ${to} and t.kind in ${LOAN_COLLECTION_KINDS}) as "paidSc",
          (select coalesce(sum(t.deposit), 0) from savings_transactions t where t.center_id = c.id and t.business_date between ${from} and ${to}) as "savingsDeposit",
          (select coalesce(sum(t.withdrawal), 0) from savings_transactions t where t.center_id = c.id and t.business_date between ${from} and ${to}) as "savingsWithdrawal"
        from centers c left join employees e on e.id = c.employee_id
        where c.office_id in (${f.offices}) ${f.center(sql`c.id`)} ${f.employee(sql`c.employee_id`)} and c.center_type = 'samity'
        order by c.code`),
    });
  };

const dailyTransactionSummary: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true, groupBy: 'section', groupTotalLabel: 'Total',
    columns: [SL, text('particulars', 'Particulars'), num('entries', 'No. of Entries', true), money('receipt', 'Receipt'), money('payment', 'Payment')],
    rows: await query(sql`
      select * from (
        select 1 as ord, 'Loan' as section, p.code || ' - ' || p.name || ' (' || initcap(replace(t.kind, '_', ' ')) || ')' as particulars, count(*)::int as entries,
               sum(case when t.kind in ('disbursement', 'partial_disbursement') then 0 else t.total end) as receipt, sum(case when t.kind in ('disbursement', 'partial_disbursement') then t.total else 0 end) as payment
        from loan_transactions t join loans l on l.id = t.loan_id join products p on p.id = l.product_id
        where t.office_id in (${f.offices}) and t.business_date = ${f.on} and t.kind not in ('transfer_in', 'transfer_out', 'write_off') group by p.code, p.name, t.kind
        union all
        select 2, 'Savings', p.code || ' - ' || p.name, count(*)::int, sum(t.deposit), sum(t.withdrawal)
        from savings_transactions t join savings_accounts a on a.id = t.savings_account_id join products p on p.id = a.product_id
        where t.office_id in (${f.offices}) and t.business_date = ${f.on} group by p.code, p.name
        union all
        select 3, 'Fees', 'Admission, pass book and loan form fee', count(*)::int, coalesce(sum(admission_fee + passbook_fee + loan_form_fee), 0), 0
        from members where office_id in (${f.offices}) and approval_date = ${f.on} having count(*) > 0
        union all
        select 4, 'Miscellaneous', 'Miscellaneous entry', count(*)::int, coalesce(sum(amount), 0), 0
        from miscellaneous_entries where office_id in (${f.offices}) and entry_date = ${f.on} having count(*) > 0) x
      order by ord, particulars`),
  });
};

// ---- members and events --------------------------------------------------------------------------------------
const memberRows = (s: ReportScope, where: SQL): Promise<Record<string, unknown>[]> =>
  query(sql`
    select c.code || ' - ' || c.name as samity, mb.code as "memberCode", mb.name as "memberName", mb.father_name as "fatherName", mb.phone, mb.national_id as "nationalId", mb.joining_date as "joiningDate",
           initcap(mb.status) as status, cat.name as category
    from members mb join centers c on c.id = mb.center_id left join member_categories cat on cat.id = mb.category_id
    where mb.office_id in (${filters(s).offices}) ${filters(s).center(sql`mb.center_id`)} and ${where}
    order by samity, mb.code`);
const MEMBER_COLUMNS = [SL, ...MEMBER, text('fatherName', 'Father Name'), text('phone', 'Mobile'), text('nationalId', 'National ID'), text('category', 'Category'), date('joiningDate', 'Admission Date'), text('status', 'Status')];

const waitingForLoan: ReportBuilder = async (s) =>
  table({ serial: true, groupBy: 'samity', columns: MEMBER_COLUMNS, rows: await memberRows(s, sql`mb.status = 'active' and not exists (select 1 from loans l where l.member_id = mb.id and l.status in ('proposed', 'approved', 'disbursed'))`) });
const inactiveMembers: ReportBuilder = async (s) => table({ serial: true, groupBy: 'samity', columns: MEMBER_COLUMNS, rows: await memberRows(s, sql`mb.status <> 'active'`) });
const memberProfiles: ReportBuilder = async (s) => table({ serial: true, groupBy: 'samity', columns: MEMBER_COLUMNS, rows: await memberRows(s, sql`mb.joining_date <= ${filters(s).on}`) });

const writeOffList =
  (declaredOnly: boolean): ReportBuilder =>
  async (s) => {
    const f = filters(s);
    const when = declaredOnly ? sql`w.stage = 'declared' and w.declare_date <= ${f.on}` : sql`w.declare_date between ${f.from} and ${f.to}`;
    return table({
      serial: true,
      columns: [SL, ...MEMBER, SAMITY, text('loanNo', 'Loan No'), date('declareDate', 'Declare Date'), date('finalDate', 'Final Date'), money('writeOffPrincipal', 'Write-off Principal'), money('writeOffInterest', 'Write-off Interest'), text('stage', 'Stage')],
      rows: await query(sql`
        select ${PARTY_SQL}, l.loan_no as "loanNo", w.declare_date as "declareDate", w.final_date as "finalDate", w.write_off_principal as "writeOffPrincipal", w.write_off_interest as "writeOffInterest", initcap(w.stage) as stage
        from write_offs w join loans l on l.id = w.loan_id join members mb on mb.id = w.member_id join centers c on c.id = w.center_id
        where w.office_id in (${f.offices}) and ${when} order by w.declare_date, mb.code`),
    });
  };

const accountCloseInfo: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true,
    columns: [SL, ...MEMBER, SAMITY, text('productCode', 'Product'), num('accountNo', 'Account No'), date('transactionDate', 'Closing Date'), money('balance', 'Paid Balance')],
    rows: await query(sql`
      select ${PARTY_SQL}, p.code as "productCode", a.account_no as "accountNo", x.transaction_date as "transactionDate", x.balance
      from account_closes x join savings_accounts a on a.id = x.savings_account_id join products p on p.id = a.product_id join members mb on mb.id = x.member_id join centers c on c.id = x.center_id
      where x.office_id in (${f.offices}) and x.transaction_date between ${f.from} and ${f.to} order by x.transaction_date, mb.code`),
  });
};

const expireList: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true,
    columns: [SL, ...MEMBER, SAMITY, text('deathType', 'Death Type'), text('expiryName', 'Expired Person'), text('relation', 'Relation'), date('expireDate', 'Expire Date'), text('causeOfDeath', 'Cause Of Death')],
    rows: await query(sql`
      select ${PARTY_SQL}, x.death_type as "deathType", x.expiry_name as "expiryName", x.relation, x.expire_date as "expireDate", x.cause_of_death as "causeOfDeath"
      from expire_infos x join members mb on mb.id = x.member_id join centers c on c.id = x.center_id
      where x.office_id in (${f.offices}) and x.expire_date between ${f.from} and ${f.to} order by x.expire_date`),
  });
};

const memberTransferReport: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true,
    columns: [SL, date('transferDate', 'Transfer Date'), text('oldMemberCode', 'Old Member Code'), text('newMemberCode', 'New Member Code'), text('memberName', 'Member Name'), text('fromSamity', 'From Samity'), text('toSamity', 'To Samity')],
    rows: await query(sql`
      select x.transfer_date as "transferDate", x.old_member_code as "oldMemberCode", x.new_member_code as "newMemberCode", mb.name as "memberName",
             fo.code || ' / ' || fc.code || ' - ' || fc.name as "fromSamity", too.code || ' / ' || tc.code || ' - ' || tc.name as "toSamity"
      from member_transfers x join members mb on mb.id = x.member_id join centers fc on fc.id = x.from_center_id join centers tc on tc.id = x.to_center_id
      join offices fo on fo.id = x.from_office_id join offices too on too.id = x.to_office_id
      where (x.from_office_id in (${f.offices}) or x.to_office_id in (${f.offices})) and x.transfer_date between ${f.from} and ${f.to} order by x.transfer_date, x.id`),
  });
};

const categoryTransferReport: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true,
    columns: [SL, date('transferDate', 'Transfer Date'), ...MEMBER, SAMITY, text('fromCategory', 'From Category'), text('toCategory', 'To Category'), money('savingBalance', 'Saving Balance')],
    rows: await query(sql`
      select x.transfer_date as "transferDate", ${PARTY_SQL}, fc.name as "fromCategory", tc.name as "toCategory", x.saving_balance as "savingBalance"
      from category_transfers x join members mb on mb.id = x.member_id join centers c on c.id = x.center_id
      join member_categories fc on fc.id = x.from_category_id join member_categories tc on tc.id = x.to_category_id
      where x.office_id in (${f.offices}) and x.transfer_date between ${f.from} and ${f.to} order by x.transfer_date, x.id`),
  });
};

const miscellaneous: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true,
    columns: [SL, date('entryDate', 'Date'), ...MEMBER, SAMITY, text('product', 'Item'), money('amount', 'Amount'), text('remarks', 'Remarks')],
    rows: await query(sql`
      select x.entry_date as "entryDate", ${PARTY_SQL}, p.code || ' - ' || p.name as product, x.amount, x.remarks
      from miscellaneous_entries x join members mb on mb.id = x.member_id join centers c on c.id = x.center_id left join products p on p.id = x.product_id
      where x.office_id in (${f.offices}) ${f.center(sql`x.center_id`)} and x.entry_date between ${f.from} and ${f.to} order by x.entry_date, mb.code`),
  });
};

const correctionList: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true,
    columns: [SL, date('createdAt', 'Entry Date'), text('kind', 'Correction'), date('businessDate', 'Transaction Date'), text('userName', 'User'), text('before', 'Before'), text('after', 'After')],
    rows: await query(sql`
      select x.created_at::date as "createdAt", initcap(replace(x.kind, '_', ' ')) as kind, x.business_date as "businessDate", u.full_name as "userName", x.before::text as before, x.after::text as after
      from correction_logs x left join users u on u.id = x.user_id
      where x.office_id in (${f.offices}) and x.created_at::date between ${f.from} and ${f.to} order by x.created_at`),
  });
};

const atAGlance: ReportBuilder = async (s) => {
  const f = filters(s);
  return table({
    serial: true,
    columns: [
      SL, text('office', 'Office'), num('samities', 'Samity', true), num('members', 'Members', true), num('borrowers', 'Borrowers', true), money('disbursed', 'Cumulative Disbursement'),
      money('outstanding', 'Loan Outstanding'), money('overdue', 'Overdue'), money('savings', 'Savings Balance'),
    ],
    rows: await query(sql`
      select o.code || ' - ' || o.name as office,
        (select count(*)::int from centers c where c.office_id = o.id and c.status = 'active' and c.center_type = 'samity') as samities,
        (select count(*)::int from members mb where mb.office_id = o.id and mb.status = 'active') as members,
        (select count(distinct l.member_id)::int from loans l where l.office_id = o.id and l.status = 'disbursed') as borrowers,
        (select coalesce(sum(t.principal), 0) from loan_transactions t where t.office_id = o.id and t.business_date <= ${f.on} and t.kind in ('disbursement', 'partial_disbursement')) as disbursed,
        (select coalesce(sum(l.principal_amount - l.principal_paid), 0) from loans l where l.office_id = o.id and l.status = 'disbursed') as outstanding,
        (select coalesce(sum(sc.principal_due - sc.principal_paid), 0) from loan_schedules sc join loans l on l.id = sc.loan_id where l.office_id = o.id and l.status = 'disbursed' and sc.due_date < ${f.on}) as overdue,
        (select coalesce(sum(a.balance), 0) from savings_accounts a where a.office_id = o.id and a.status = 'active') as savings
      from offices o where o.id in (${f.offices}) order by o.code`),
  });
};

const SPECIAL = sql`('special_collection')`;
const REBATE = sql`('rebate', 'transfer_settlement')`;

export const OPERATIONAL_REPORTS: Record<string, ReportBuilder> = {
  'product-list': productList,
  'samity-list-report': samityList,
  'employee-list-report': employeeList,
  'staff-profile-report': employeeList,
  'working-log': workingLog,
  'working-log-info': workingLog,
  'working-log-officewise': workingLog,
  'disbursement-register': disbursementRegister,
  'loan-disburse': disbursementRegister,
  'pending-disburse-list': pendingDisburse,
  'borrower-loan-approval-list': loanApprovals,
  'loan-approval-report': loanApprovals,
  'paid-off-list': paidOffList,
  'loan-balance': loanBalance,
  'group-ledger-loan': loanBalance,
  'overdue-borrower-list-all': overdueList,
  'overdue-borrower-list-new': overdueList,
  'overdue-borrower-list-all-mpw': overdueList,
  'overdue-borrower-list-new-mpw': overdueList,
  'overdue-classification': overdueClassification,
  'provision-calculation': overdueClassification,
  'business-wise-loan-classification': overdueClassification,
  'repayment-schedule': schedule,
  'repayment-schedule-report': schedule,
  'monthly-installment-schedule-report': schedule,
  'loan-ledger': loanLedger(false),
  'borrower-ledger': loanLedger(false),
  'member-all-loan-information-report': loanLedger(false),
  'get-history': loanLedger(false),
  'borrower-loan-ledger-date-range': loanLedger(true),
  'daily-loan-collection': dailyLoanCollection(false),
  'member-list-on-loan-collection': dailyLoanCollection(false),
  'special-loan-collection-info': dailyLoanCollection(true, SPECIAL),
  'rebate-list': dailyLoanCollection(true, REBATE),
  'samity-wise-loan-sc': dailyLoanCollection(true),
  'daily-saving-collection': dailySavingCollection(false),
  'special-saving-collection-info': dailySavingCollection(true, sql`and t.source = 'special'`),
  'staffwise-specialsavings': dailySavingCollection(true, sql`and t.source = 'special'`),
  'withdrawal-info': dailySavingCollection(true, sql`and t.withdrawal > 0`),
  'saving-withdrawal-memberwise': dailySavingCollection(true, sql`and t.withdrawal > 0`),
  'savings-withdrawal-member-samity-wise': dailySavingCollection(true, sql`and t.withdrawal > 0`),
  'saving-ledger': savingLedger(false),
  'members-savings-ledger-date-range': savingLedger(true),
  'saving-balance': savingBalance,
  'group-ledger-savings': savingBalance,
  'zero-balance-list': zeroBalance,
  'loan-and-savings-balance': loanAndSavingsBalance,
  'member-loan-and-savings-balance': loanAndSavingsBalance,
  'loan-and-savings-collection-sheet': collectionSheet,
  'loan-and-savings-collection-sheet-new': collectionSheet,
  'loan-and-savings-collection-sheet-memberwise': collectionSheet,
  'daily-collection-sheet': collectionSheet,
  'weekly-collections-sheet': collectionSheet,
  'monthly-loan-collection-sheet': collectionSheet,
  'monthly-collections-sheet-with-savings': collectionSheet,
  'daily-recoverable-and-recovery': recoverableAndRecovery(false),
  dailyrecoverablereceipt: recoverableAndRecovery(false),
  'recoverable-report': recoverableAndRecovery(true),
  'recovery-report': recoverableAndRecovery(true),
  'recoverable-and-recovery-register': recoverableAndRecovery(true),
  'recoverable-register-day-wise': recoverableAndRecovery(true),
  'loan-and-savings-collection-samity-wise': recoverableAndRecovery(true),
  'loan-and-savings-coll-statement-samity-wise': recoverableAndRecovery(true),
  'loan-and-savings-collection-samity-wise-staff': recoverableAndRecovery(true),
  'samity-wise-loan-and-savings-collection-weekly': recoverableAndRecovery(true),
  'staff-wise-loan-and-savings-collection-weekly': recoverableAndRecovery(true),
  'organizerwise-recovery-statement': recoverableAndRecovery(true),
  'daily-transaction-summary': dailyTransactionSummary,
  'member-list-for-waiting-loan': waitingForLoan,
  'inactive-member-list': inactiveMembers,
  'members-profile-by-option': memberProfiles,
  'writeoff-list': writeOffList(false),
  'prewriteoff-list-report': writeOffList(true),
  'prewriteoffofficewise-list-report': writeOffList(true),
  'account-close-information': accountCloseInfo,
  'expire-list-report': expireList,
  'member-transferreport': memberTransferReport,
  'category-transfer-report': categoryTransferReport,
  'miscellaneous-memberwise': miscellaneous,
  'correction-entry-list': correctionList,
  'branch-wise-at-a-glance': atAGlance,
  'branch-wise-loan-information': atAGlance,
  'office-dash-board': atAGlance,
};
