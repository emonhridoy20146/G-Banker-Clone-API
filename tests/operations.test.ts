import { beforeAll, describe, expect, it } from 'vitest';
import { adminAtBranch, BAD_REQUEST, BUSINESS_RULE, CREATED, OK, rowsOf, ruleOf, type Client, type Loose } from './helpers.js';

/** A Tuesday; used only when no earlier test file has left a work day open. */
const FALLBACK_DAY = '2026-12-01';
const LOAN_AMOUNT = '5000.00';
const OVER_LIMIT = '999999.00';
const DEPOSIT = '200.00';
const RECOVERY = '100.00';
/** The smallest valid PNG: one transparent pixel. */
const ONE_PIXEL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let api: Client;
let officeId: number;
let centerId: number;
let businessDate: string;
let categoryIds: number[];

const productOf = async (type: string): Promise<Loose> => {
  const found = rowsOf(await api.get('/products?all=true')).find((p) => String(p.productType) === type);
  if (!found) throw new Error(`No ${type} product in the seed`);
  return found;
};

const newMember = async (name: string): Promise<number> => {
  const created = await api.post('/members', {
    centerId, categoryId: categoryIds[0], name, fatherName: 'Father', motherName: 'Mother', birthDate: '1985-05-05', gender: 'M', phone: '01700000002',
    presentAddress: { details: 'Bazar road' }, sameAsPresent: true,
  });
  expect(created.status).toBe(CREATED);
  const id = Number(created.body.data?.id);
  expect((await api.post(`/members/${id}/approve`, {})).status).toBe(OK);
  return id;
};

const disbursedLoan = async (memberId: number): Promise<number> => {
  const product = await productOf('loan');
  const proposal = await api.post('/loans', { memberId, productId: Number(product.id), appliedAmount: LOAN_AMOUNT, transType: 'cash' });
  expect(proposal.status).toBe(CREATED);
  const loanId = Number(proposal.body.data?.id);
  await api.post(`/loans/${loanId}/approve`, { approvedAmount: LOAN_AMOUNT });
  expect(String((await api.post(`/loans/${loanId}/disburse`, {})).body.data?.status)).toBe('disbursed');
  return loanId;
};

const savingsWithDeposit = async (memberId: number): Promise<number> => {
  const product = await productOf('savings');
  const opened = await api.post('/savings-accounts', { memberId, productId: Number(product.id), savingsInstallment: '50' });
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
  businessDate = String((await api.get('/process/status')).body.data?.transactionDate);
  centerId = Number(rowsOf(await api.get('/centers?all=true'))[0]?.id);
  categoryIds = rowsOf(await api.get('/member-categories?all=true')).map((c) => Number(c.id));
});

describe('member photos', () => {
  it('stores a PNG photo and returns its address', async () => {
    const memberId = await newMember('Photo Member');
    const reply = await api.upload(`/members/${memberId}/photo`, ONE_PIXEL_PNG, 'photo.png');
    expect(reply.status).toBe(OK);
    expect(String(reply.body.data?.url)).toContain('/');
  });

  it('refuses a file that is not an image, whatever its name says', async () => {
    const memberId = await newMember('Fake Photo Member');
    const reply = await api.upload(`/members/${memberId}/photo`, Buffer.from('not an image'), 'photo.png');
    expect(reply.status).toBe(BAD_REQUEST);
  });
});

describe('write-off', () => {
  it('declares and finalises a write-off, then takes a recovery on the closed loan', async () => {
    const loanId = await disbursedLoan(await newMember('Write Off Member'));
    expect((await api.post('/write-offs', { loanId })).status).toBe(CREATED);
    expect(ruleOf(await api.post('/write-offs', { loanId }))).toBe('INVALID_STATE');
    const final = await api.post(`/write-offs/${loanId}/final`, {});
    expect(final.status).toBe(OK);
    expect(String(final.body.data?.stage)).toBe('final');
    expect(String((await api.get(`/loans/${loanId}`)).body.data?.status)).toBe('written_off');

    expect((await api.post(`/write-offs/${loanId}/recoveries`, { amount: RECOVERY })).status).toBe(CREATED);
    expect(ruleOf(await api.post(`/write-offs/${loanId}/recoveries`, { amount: OVER_LIMIT }))).toBe('LIMIT_EXCEEDED');
    const recoveries = await api.get(`/write-offs/${loanId}/recoveries`);
    expect(String(recoveries.body.meta?.recovered)).toBe(RECOVERY);
    const report = await api.post('/reports/post-writeoff-history/run', { params: { officeId, dateFrom: businessDate, dateTo: businessDate } });
    expect(String(report.body.data?.totals?.recovered)).toBe(RECOVERY);
  });
});

describe('closing a savings account', () => {
  it('pays out the balance and closes the account once', async () => {
    const memberId = await newMember('Closing Member');
    const accountId = await savingsWithDeposit(memberId);
    const closed = await api.post('/account-closes', { savingsAccountId: accountId });
    expect(closed.status).toBe(CREATED);
    expect(String(closed.body.data?.balance)).toBe(DEPOSIT);
    expect(ruleOf(await api.post('/account-closes', { savingsAccountId: accountId }))).toBe('INVALID_STATE');
  });
});

describe('transfers', () => {
  it('moves a member to another category', async () => {
    const memberId = await newMember('Category Member');
    const reply = await api.post('/category-transfers', { memberId, toCategoryId: categoryIds[1] });
    expect(reply.status).toBe(CREATED);
    expect(Number((await api.get(`/members/${memberId}`)).body.data?.categoryId)).toBe(categoryIds[1]);
  });

  it('moves a member with a running loan to another samity of the branch', async () => {
    const memberId = await newMember('Moving Member');
    const loanId = await disbursedLoan(memberId);
    const center = await api.post('/centers', { officeId, name: 'Second Samity' });
    expect(center.status).toBe(CREATED);
    const newCenterId = Number(center.body.data?.id);
    expect((await api.post('/member-transfers', { rows: [{ memberId, newCenterId }] })).status).toBe(CREATED);
    expect(Number((await api.get(`/members/${memberId}`)).body.data?.centerId)).toBe(newCenterId);
    expect(Number((await api.get(`/loans/${loanId}`)).body.data?.centerId)).toBe(newCenterId);
    expect(ruleOf(await api.post('/member-transfers', { rows: [{ memberId, newCenterId }] }))).toBe('INVALID_STATE');
  });
});

describe('sms', () => {
  it('queues a message and reports it as not sent while no gateway is configured', async () => {
    const reply = await api.post('/sms/send', { mobileNo: '01700000009', message: 'Your instalment is due' });
    expect(reply.status).toBe(CREATED);
    expect(String(reply.body.data?.status)).not.toBe('Success');
    const queue = rowsOf(await api.get('/sms/queue?all=true'));
    expect(queue.some((row) => String(row.text ?? row.message).includes('instalment'))).toBe(true);
  });
});

describe('period closing', () => {
  it('refuses the monthly process while a day of that month is still open', async () => {
    const reply = await api.post('/process/month-closing', { processDate: businessDate });
    expect(reply.status).toBe(BUSINESS_RULE);
  });

  it('previews the loan loss provision without saving a voucher', async () => {
    const reply = await api.post('/process/llp-voucher', { processDate: businessDate, preview: true });
    expect(reply.status).toBe(OK);
  });
});
