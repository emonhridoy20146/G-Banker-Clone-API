import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_ENV } from './env.js';
import { adminAtBranch, BAD_REQUEST, CREATED, OK, rowsOf, ruleOf, signIn, type Client, type Loose } from './helpers.js';

/** A Tuesday; used only when no earlier test file has left a work day open. */
const FALLBACK_DAY = '2026-12-01';
const HEAD_OFFICE_ID = 5;
const LOAN_AMOUNT = '6000.00';
const DEPOSIT = '1200.00';
const TOO_MUCH_INTEREST = '999999.00';

let api: Client;
let officeId: number;
let centerId: number;
let categoryId: number;

const productsOf = async (type: string): Promise<Loose[]> => rowsOf(await api.get('/products?all=true')).filter((p) => String(p.productType) === type);

const firstProduct = async (type: string): Promise<Loose> => {
  const [found] = await productsOf(type);
  if (!found) throw new Error(`No ${type} product in the seed`);
  return found;
};

const newMember = async (name: string): Promise<number> => {
  const created = await api.post('/members', {
    centerId, categoryId, name, fatherName: 'Father', motherName: 'Mother', birthDate: '1988-03-03', gender: 'F', phone: '01700000003',
    presentAddress: { details: 'School road' }, sameAsPresent: true,
  });
  expect(created.status).toBe(CREATED);
  const id = Number(created.body.data?.id);
  expect((await api.post(`/members/${id}/approve`, {})).status).toBe(OK);
  return id;
};

const disbursedLoan = async (memberId: number, productId: number): Promise<Loose> => {
  const proposal = await api.post('/loans', { memberId, productId, appliedAmount: LOAN_AMOUNT, transType: 'cash' });
  expect(proposal.status).toBe(CREATED);
  const loanId = Number(proposal.body.data?.id);
  await api.post(`/loans/${loanId}/approve`, { approvedAmount: LOAN_AMOUNT });
  const disbursed = await api.post(`/loans/${loanId}/disburse`, {});
  expect(String(disbursed.body.data?.status)).toBe('disbursed');
  return disbursed.body.data ?? {};
};

const savingsWithDeposit = async (memberId: number): Promise<number> => {
  const product = await firstProduct('savings');
  const opened = await api.post('/savings-accounts', { memberId, productId: Number(product.id), savingsInstallment: '100' });
  expect(opened.status).toBe(CREATED);
  const accountId = Number(opened.body.data?.id);
  const deposit = await api.post('/collections', { memberId, loans: [], savings: [{ savingsAccountId: accountId, deposit: DEPOSIT, withdrawal: '0' }] });
  expect(deposit.status).toBe(CREATED);
  return accountId;
};

beforeAll(async () => {
  ({ api, officeId } = await adminAtBranch());
  const status = await api.get('/process/status');
  if (String(status.body.data?.status) !== 'open') await api.post('/process/day-start', { businessDate: FALLBACK_DAY });
  centerId = Number(rowsOf(await api.get('/centers?all=true'))[0]?.id);
  categoryId = Number(rowsOf(await api.get('/member-categories?all=true'))[0]?.id);
});

describe('employee transfer', () => {
  it('moves an employee to another office and keeps the history', async () => {
    const created = await api.post('/employees', {
      officeId, code: 'E-TR-01', name: 'Transfer Officer', address: 'Branch road', gender: 'M', birthDate: '1990-01-01', joiningDate: '2025-01-01',
    });
    expect(created.status).toBe(CREATED);
    const employeeId = Number(created.body.data?.id);

    const same = await api.post('/employee-transfers', { employeeId, newOfficeId: officeId, releaseDate: '2026-11-30', joiningDate: '2026-12-01' });
    expect(ruleOf(same)).toBe('INVALID_STATE');
    const backwards = await api.post('/employee-transfers', { employeeId, newOfficeId: HEAD_OFFICE_ID, releaseDate: '2026-12-01', joiningDate: '2026-11-30' });
    expect(backwards.status).toBe(BAD_REQUEST);

    const moved = await api.post('/employee-transfers', { employeeId, newOfficeId: HEAD_OFFICE_ID, releaseDate: '2026-11-30', joiningDate: '2026-12-01' });
    expect(moved.status).toBe(CREATED);
    const history = rowsOf(await api.get(`/employee-transfers?employeeId=${employeeId}`));
    expect(history.map((row) => Number(row.officeId)).sort()).toEqual([officeId, HEAD_OFFICE_ID].sort());
    expect(history.find((row) => Number(row.officeId) === officeId)?.releaseDate).toBe('2026-11-30');
  });
});

describe('disbursement transfer', () => {
  it('moves the principal balance of a running loan to a new loan of another product', async () => {
    const [from, to] = await productsOf('loan');
    if (!from || !to) throw new Error('The seed needs two loan products');
    const memberId = await newMember('Transfer Borrower');
    const old = await disbursedLoan(memberId, Number(from.id));

    expect((await api.post('/disbursement-transfers', { loanId: Number(old.id), trProductId: Number(from.id) })).status).toBe(BAD_REQUEST);
    const moved = await api.post('/disbursement-transfers', { loanId: Number(old.id), trProductId: Number(to.id) });
    expect(moved.status).toBe(CREATED);
    expect(moved.body.data?.principalBalance).toBe(LOAN_AMOUNT);

    const oldLoan = await api.get(`/loans/${String(old.id)}`);
    expect(String(oldLoan.body.data?.status)).not.toBe('disbursed');
    const newLoan = await api.get(`/loans/${String(moved.body.data?.newLoanId)}`);
    expect(String(newLoan.body.data?.status)).toBe('disbursed');
    expect(Number(newLoan.body.data?.productId)).toBe(Number(to.id));
    expect(newLoan.body.data?.principalAmount).toBe(LOAN_AMOUNT);

    const again = await api.post('/disbursement-transfers', { loanId: Number(old.id), trProductId: Number(to.id) });
    expect(ruleOf(again)).toBe('INVALID_STATE');
  });
});

describe('immature closing of a savings account', () => {
  it('quotes the interest, refuses more than calculated, then pays out and closes', async () => {
    const memberId = await newMember('Immature Saver');
    const accountId = await savingsWithDeposit(memberId);

    const quote = await api.get(`/immature-lts?savingsAccountId=${accountId}`);
    expect(quote.status).toBe(OK);
    expect(quote.body.data?.balance).toBe(DEPOSIT);

    const greedy = await api.post('/immature-lts', { savingsAccountId: accountId, approveInterest: TOO_MUCH_INTEREST });
    expect(ruleOf(greedy)).toBe('LIMIT_EXCEEDED');

    const closed = await api.post('/immature-lts', { savingsAccountId: accountId, approveInterest: String(quote.body.data?.calcInterest) });
    expect(closed.status).toBe(CREATED);
    const again = await api.post('/immature-lts', { savingsAccountId: accountId, approveInterest: '0' });
    expect(ruleOf(again)).toBe('INVALID_STATE');
  });
});

describe('half-yearly savings interest', () => {
  it('calculates interest for the half year, adds it once, and refuses a second add', async () => {
    const memberId = await newMember('Interest Saver');
    const accountId = await savingsWithDeposit(memberId);

    const calc = await api.post('/process/half-yearly-interest', {});
    expect(calc.status).toBe(OK);
    const details = (calc.body.data?.details ?? {}) as Loose;
    expect(Number(details.accounts)).toBeGreaterThan(0);

    const rows = rowsOf(await api.get('/process/half-yearly-interest'));
    const mine = rows.find((row) => Number(row.savingsAccountId) === accountId);
    expect(mine?.isAdded).toBe(false);

    const added = await api.post('/process/half-yearly-interest-add', {});
    expect(added.status).toBe(OK);
    const after = rowsOf(await api.get('/process/half-yearly-interest')).find((row) => Number(row.savingsAccountId) === accountId);
    expect(after?.isAdded).toBe(true);

    const account = await api.get(`/savings-accounts/${accountId}`);
    expect(account.body.data?.interestTotal).toBe(mine?.interest);

    expect(ruleOf(await api.post('/process/half-yearly-interest-add', {}))).toBe('INVALID_STATE');
  });
});

describe('year closing', () => {
  it('reports what is missing while a day of the year is open and refuses to close', async () => {
    const pre = await api.post('/process/pre-year-closing', {});
    expect(pre.status).toBe(OK);
    const details = (pre.body.data?.details ?? {}) as Loose;
    expect(details.ready).toBe(false);
    const checks = (details.checks ?? []) as Loose[];
    expect(checks.find((check) => String(check.key) === 'noRunningDay')?.ok).toBe(false);
    expect(typeof details.surplus).toBe('string');

    expect(ruleOf(await api.post('/process/year-closing', {}))).toBe('INVALID_STATE');
  });
});

describe('full year closing in an office without business', () => {
  /** The financial year starts in July, so 30 June closes a year. A Tuesday. */
  const YEAR_END = '2026-06-30';
  const head = { officeId: HEAD_OFFICE_ID };

  it('closes the last day and month, passes the pre-closing checks, then closes the year once', async () => {
    const headApi = await signIn(String(TEST_ENV.SEED_ADMIN_USERNAME), String(TEST_ENV.SEED_ADMIN_PASSWORD), HEAD_OFFICE_ID);
    expect((await headApi.post('/process/day-start', { ...head, businessDate: YEAR_END })).status).toBe(OK);
    expect((await headApi.post('/process/auto-vouchers', head)).status).toBe(OK);
    expect((await headApi.post('/process/post-to-ledger', head)).status).toBe(OK);
    expect((await headApi.post('/process/day-end', head)).status).toBe(OK);
    expect((await headApi.post('/process/month-closing', { ...head, processDate: YEAR_END })).status).toBe(OK);

    expect(ruleOf(await headApi.post('/process/year-closing', { ...head, processDate: YEAR_END }))).toBe('INVALID_STATE');
    const pre = await headApi.post('/process/pre-year-closing', { ...head, processDate: YEAR_END });
    expect((pre.body.data?.details as Loose | undefined)?.ready).toBe(true);

    expect((await headApi.post('/process/year-closing', { ...head, processDate: YEAR_END })).status).toBe(OK);
    expect(ruleOf(await headApi.post('/process/year-closing', { ...head, processDate: YEAR_END }))).toBe('INVALID_STATE');
  });
});

