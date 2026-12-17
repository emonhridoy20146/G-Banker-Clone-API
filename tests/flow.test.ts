import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_ENV } from './env.js';
import {
  adminAtBranch, anonymous, BAD_REQUEST, BUSINESS_RULE, codeOf, CONFLICT, CREATED, FORBIDDEN, OK, rowsOf, ruleOf, signIn, UNAUTHENTICATED,
  type Client, type Loose,
} from './helpers.js';

// A Tuesday and the following Tuesday: neither is the weekly holiday (Friday) of the seed.
const DAY_ONE = '2026-12-01';
const DAY_TWO = '2026-12-08';
const A_FRIDAY = '2026-12-04';
const LOAN_AMOUNT = '10000.00';
const FIRST_DEPOSIT = '100.00';
const CORRECTED_DEPOSIT = 60;
const DEEPEST_ACCOUNT_LEVEL = 5;

let api: Client;
let officeId: number;
let centerId: number;
let memberId: number;
let savingsAccountId: number;
let loanId: number;

const money = (value: Loose | undefined): number => Number(value);
const productOf = async (type: string): Promise<Loose> => {
  const found = rowsOf(await api.get('/products?all=true')).find((p) => String(p.productType) === type);
  if (!found) throw new Error(`No ${type} product in the seed`);
  return found;
};
const trialBalance = async (): Promise<Loose> => {
  const reply = await api.post('/reports/acc-trial-balance/run', { params: { officeId, dateFrom: DAY_ONE, dateTo: DAY_TWO, accLevel: DEEPEST_ACCOUNT_LEVEL } });
  expect(reply.status).toBe(OK);
  return reply.body.data?.totals as Loose;
};

beforeAll(async () => {
  ({ api, officeId } = await adminAtBranch());
  centerId = Number(rowsOf(await api.get('/centers?all=true'))[0]?.id);
});

describe('authentication', () => {
  it('answers the health check without a session', async () => {
    expect((await anonymous.get('/health')).status).toBe(OK);
  });

  it('rejects a wrong password and a missing token', async () => {
    const wrong = await anonymous.post('/auth/login', { username: TEST_ENV.SEED_ADMIN_USERNAME, password: 'not-the-password' });
    expect(wrong.status).toBe(UNAUTHENTICATED);
    expect((await anonymous.get('/products')).status).toBe(UNAUTHENTICATED);
  });

  it('returns the menu of the signed-in user', async () => {
    const menu = await api.get('/auth/menu');
    expect(menu.status).toBe(OK);
    expect(rowsOf(menu).length).toBeGreaterThan(0);
  });
});

describe('master data', () => {
  it('reports validation problems per field', async () => {
    const reply = await api.post('/products', { name: 'No code' });
    expect(reply.status).toBe(BAD_REQUEST);
    expect(codeOf(reply)).toBe('VALIDATION_ERROR');
    expect(String(reply.body.error?.details?.[0]?.path)).toBe('code');
  });

  it('refuses a duplicate code', async () => {
    const existing = await productOf('loan');
    const reply = await api.post('/products', { code: existing.code, name: 'Again', productType: 'loan' });
    expect(reply.status).toBe(CONFLICT);
  });
});

describe('work day', () => {
  it('refuses transactions before the day is started', async () => {
    const reply = await api.post('/members', { centerId, categoryId: 1, name: 'Too Early', fatherName: 'F', motherName: 'M', birthDate: '1990-01-01', gender: 'F', phone: '01700000000', presentAddress: { details: 'Village road' }, sameAsPresent: true });
    expect(reply.status).toBe(BUSINESS_RULE);
    expect(ruleOf(reply)).toBe('DAY_NOT_OPEN');
  });

  it('does not start a day on the weekly holiday', async () => {
    const reply = await api.post('/process/day-start', { businessDate: A_FRIDAY });
    expect(ruleOf(reply)).toBe('HOLIDAY');
  });

  it('starts one day at a time', async () => {
    expect((await api.post('/process/day-start', { businessDate: DAY_ONE })).status).toBe(OK);
    expect(ruleOf(await api.post('/process/day-start', { businessDate: DAY_TWO }))).toBe('DAY_ALREADY_OPEN');
    expect(String((await api.get('/process/status')).body.data?.transactionDate)).toBe(DAY_ONE);
  });
});

describe('member, savings and loan', () => {
  it('admits and approves a member', async () => {
    const category = rowsOf(await api.get('/member-categories?all=true'))[0];
    const created = await api.post('/members', {
      centerId, categoryId: Number(category?.id), name: 'Test Member', fatherName: 'Father', motherName: 'Mother', birthDate: '1990-01-01', gender: 'F', phone: '01700000001',
      presentAddress: { details: 'Village road' }, sameAsPresent: true,
    });
    expect(created.status).toBe(CREATED);
    expect(String(created.body.data?.status)).toBe('pending');
    memberId = Number(created.body.data?.id);
    const approved = await api.post(`/members/${memberId}/approve`, {});
    expect(String(approved.body.data?.status)).toBe('active');
  });

  it('opens a savings account and takes a deposit', async () => {
    const product = await productOf('savings');
    const opened = await api.post('/savings-accounts', { memberId, productId: Number(product.id), savingsInstallment: '50' });
    expect(opened.status).toBe(CREATED);
    savingsAccountId = Number(opened.body.data?.id);
    const deposit = await api.post('/collections', { memberId, loans: [], savings: [{ savingsAccountId, deposit: FIRST_DEPOSIT, withdrawal: '0' }] });
    expect(deposit.status).toBe(CREATED);
    const summary = await api.get(`/members/${memberId}/summary`);
    expect(String(summary.body.data?.savingsAccounts?.[0]?.balance)).toBe(FIRST_DEPOSIT);
  });

  it('refuses a withdrawal above the balance', async () => {
    const reply = await api.post('/collections', { memberId, loans: [], savings: [{ savingsAccountId, deposit: '0', withdrawal: '5000' }] });
    expect(ruleOf(reply)).toBe('INSUFFICIENT_BALANCE');
  });

  it('takes a loan from proposal to disbursement with a schedule that adds up', async () => {
    const product = await productOf('loan');
    const proposal = await api.post('/loans', { memberId, productId: Number(product.id), appliedAmount: LOAN_AMOUNT, transType: 'cash' });
    expect(proposal.status).toBe(CREATED);
    loanId = Number(proposal.body.data?.id);
    expect((await api.post(`/loans/${loanId}/disburse`, {})).status).toBe(BUSINESS_RULE);
    expect(String((await api.post(`/loans/${loanId}/approve`, { approvedAmount: LOAN_AMOUNT })).body.data?.status)).toBe('approved');
    const disbursed = await api.post(`/loans/${loanId}/disburse`, {});
    expect(String(disbursed.body.data?.status)).toBe('disbursed');

    const schedule = rowsOf(await api.get(`/loans/${loanId}/schedule`));
    const principal = schedule.reduce((sum, row) => sum + money(row.principalDue), 0);
    const serviceCharge = schedule.reduce((sum, row) => sum + money(row.scDue), 0);
    expect(principal).toBeCloseTo(money(disbursed.body.data?.principalAmount));
    expect(serviceCharge).toBeCloseTo(money(disbursed.body.data?.scTotal));
  });

  it('does not give a second open loan of the same product', async () => {
    const product = await productOf('loan');
    const reply = await api.post('/loans', { memberId, productId: Number(product.id), appliedAmount: LOAN_AMOUNT, transType: 'cash' });
    expect(ruleOf(reply)).toBe('OPEN_LOAN_EXISTS');
  });
});

describe('day end and books', () => {
  it('needs vouchers and ledger posting before the day can be completed', async () => {
    expect(ruleOf(await api.post('/process/day-end', {}))).toBe('VOUCHERS_NOT_GENERATED');
    expect((await api.post('/process/auto-vouchers', {})).status).toBe(OK);
    expect(ruleOf(await api.post('/process/day-end', {}))).toBe('LEDGER_NOT_POSTED');
    expect((await api.post('/process/post-to-ledger', {})).status).toBe(OK);
    expect((await api.post('/process/day-end', {})).status).toBe(OK);
  });

  it('collects an instalment on the next day from the samity sheet', async () => {
    expect((await api.post('/process/day-start', { businessDate: DAY_TWO })).status).toBe(OK);
    const row = rowsOf(await api.get(`/collections/loan-sheet?centerId=${centerId}`)).find((r) => Number(r.loanId) === loanId);
    expect(money(row?.dueLoan)).toBeGreaterThan(0);
    const saved = await api.post('/collections/loan-sheet', { centerId, rows: [{ loanId, loanPaid: String(row?.dueLoan), scPaid: String(row?.dueSc) }] });
    expect(saved.status).toBe(OK);
    const after = rowsOf(await api.get(`/collections/loan-sheet?centerId=${centerId}`)).find((r) => Number(r.loanId) === loanId);
    expect(money(after?.principalBalance)).toBeCloseTo(Number(LOAN_AMOUNT) - money(row?.dueLoan));
    const grid = rowsOf(await api.get(`/collections?centerId=${centerId}`)).find((r) => Number(r.loanId) === loanId);
    expect(grid?.source).toBe('sheet');
    expect(grid?.editable).toBe(false);
  });

  it('refuses to collect more than the loan balance', async () => {
    const reply = await api.post('/collections/loan-sheet', { centerId, rows: [{ loanId, loanPaid: '999999', scPaid: '0' }] });
    expect(ruleOf(reply)).toBe('LIMIT_EXCEEDED');
  });

  it('keeps the trial balance in balance after the automatic vouchers', async () => {
    await api.post('/process/auto-vouchers', {});
    await api.post('/process/post-to-ledger', {});
    const totals = await trialBalance();
    expect(money(totals.debit)).toBeGreaterThan(0);
    expect(money(totals.debit)).toBeCloseTo(money(totals.credit));
    expect(money(totals.closingDr)).toBeCloseTo(money(totals.closingCr));
  });

  it('moves a wrong collection of a completed day and rebuilds that day', async () => {
    const source = await api.get(`/corrections/savings-installments/source?savingsAccountId=${savingsAccountId}&errorDate=${DAY_ONE}`);
    expect(String(source.body.data?.deposit)).toBe(FIRST_DEPOSIT);
    const corrected = await api.post('/corrections/savings-installments', { from: { savingsAccountId, errorDate: DAY_ONE }, to: { savingsAccountId, deposit: String(CORRECTED_DEPOSIT), withdrawal: '0' } });
    expect(corrected.status).toBe(CREATED);
    const summary = await api.get(`/members/${memberId}/summary`);
    expect(money(summary.body.data?.savingsAccounts?.[0]?.balance)).toBeCloseTo(CORRECTED_DEPOSIT);
    const totals = await trialBalance();
    expect(money(totals.closingDr)).toBeCloseTo(money(totals.closingCr));
  });
});

describe('reports', () => {
  it('runs a report as JSON and as a spreadsheet', async () => {
    const json = await api.post('/reports/daily-loan-collection/run', { params: { officeId, date: DAY_TWO } });
    expect(json.status).toBe(OK);
    expect(String(json.body.data?.title)).toBe('Daily Loan Collection');
    const file = await api.post('/reports/daily-loan-collection/run', { params: { officeId, date: DAY_TWO }, format: 'xlsx' });
    expect(file.status).toBe(OK);
  });

  it('asks for required parameters and runs a default-layout report', async () => {
    expect((await api.post('/reports/disbursement-register/run', { params: { officeId } })).status).toBe(BAD_REQUEST);
    expect((await api.post('/reports/pomis-1-savings-statement/run', { params: { dateFrom: DAY_ONE, dateTo: DAY_TWO } })).status).toBe(OK);
  });
});

describe('permissions', () => {
  it('lets a read-only role see a page but not change it', async () => {
    const role = await api.post('/roles', { name: 'Viewer' });
    expect(role.status).toBe(CREATED);
    const roleId = Number(role.body.data?.id);
    expect((await api.put(`/security/roles/${roleId}/permissions`, { permissions: [{ pageKey: 'setup.products', level: 'readonly' }] })).status).toBe(OK);
    const password = 'Viewer@12345';
    const user = await api.post('/users', { username: 'viewer', fullName: 'Read Only', roleId, password, officeId });
    expect(user.status).toBe(CREATED);

    const viewer = await signIn('viewer', password, officeId);
    expect((await viewer.get('/products')).status).toBe(OK);
    expect((await viewer.post('/products', { code: '99.99', name: 'Not allowed', productType: 'loan' })).status).toBe(FORBIDDEN);
    expect((await viewer.get('/users')).status).toBe(FORBIDDEN);
  });
});
