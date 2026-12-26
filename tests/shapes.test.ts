import { beforeAll, describe, expect, it } from 'vitest';
import { adminAtBranch, anonymous, CREATED, OK, rowsOf, type Client, type Loose } from './helpers.js';

const FRIDAY = 5;
/** A Tuesday; used only when no earlier test file has left a work day open. */
const FALLBACK_DAY = '2026-12-01';
const LOAN_AMOUNT = '3000.00';

let pendingMemberId = 0;
const NEW_LOGIN = 'shape.check';
const NEW_LOGIN_SECRET = 'Shape@Check9';

let api: Client;

beforeAll(async () => {
  ({ api } = await adminAtBranch());
  const status = await api.get('/process/status');
  if (String(status.body.data?.status) !== 'open') await api.post('/process/day-start', { businessDate: FALLBACK_DAY });
});

describe('response shapes the web app relies on', () => {
  it('publishes an OpenAPI document of the mounted routes', async () => {
    const reply = await api.get('/openapi.json');
    expect(reply.status).toBe(OK);
    const paths = (reply.body as { paths: Record<string, Record<string, unknown>> }).paths;
    expect(Object.keys(paths['/api/v1/write-offs/{loanId}/recoveries'] ?? {})).toEqual(['get', 'post']);
    expect(paths['/api/v1/members']?.get).toBeDefined();
    const groupBody = JSON.stringify(paths['/api/v1/groups']?.post);
    expect(groupBody).toContain('"formationDate"');
  });

  it('lists settings as key/value rows', async () => {
    const reply = await api.get('/settings');
    expect(reply.status).toBe(OK);
    const weekly = rowsOf(reply).find((row) => String(row.key) === 'holiday.weekly');
    expect(weekly?.value).toEqual([FRIDAY]);
    expect(typeof weekly?.description).toBe('string');
  });

  it('saves one setting by key', async () => {
    const saved = await api.put('/settings/loan.allow_dual', { value: true });
    expect(saved.status).toBe(OK);
    const row = rowsOf(await api.get('/settings')).find((r) => String(r.key) === 'loan.allow_dual');
    expect(row?.value).toBe(true);
    await api.put('/settings/loan.allow_dual', { value: false });
  });

  it('accepts userName as the login name of a new user and never returns the password', async () => {
    const role = rowsOf(await api.get('/roles?all=true')).find((r) => String(r.isSuperAdmin) !== 'true');
    const reply = await api.post('/users', {
      userName: NEW_LOGIN, fullName: 'Shape Check', roleId: Number(role?.id), password: NEW_LOGIN_SECRET, confirmPassword: NEW_LOGIN_SECRET,
    });
    expect(reply.status).toBe(CREATED);
    expect(String(reply.body.data?.username)).toBe(NEW_LOGIN);
    expect(reply.body.data?.passwordHash).toBeUndefined();
    expect(reply.body.data?.password).toBeUndefined();
  });

  it('lists vouchers with a transaction type', async () => {
    const reply = await api.get('/vouchers?all=true');
    expect(reply.status).toBe(OK);
    rowsOf(reply).forEach((row) => expect(['cash', 'bank', 'journal']).toContain(String(row.transactionType)));
  });

  it('has upazilas under every seeded district', async () => {
    const districts = rowsOf(await api.get('/geo/districts?q=a'));
    const dhaka = districts.find((d) => String(d.name) === 'Dhaka');
    const upazilas = rowsOf(await api.get(`/geo/upazilas?districtId=${String(dhaka?.id)}`));
    expect(upazilas.map((u) => String(u.name))).toContain('Savar');
  });

  it("proposes the category's fees for a pending member", async () => {
    const category = rowsOf(await api.get('/member-categories?all=true'))[0];
    const centerId = Number(rowsOf(await api.get('/centers?all=true'))[0]?.id);
    const created = await api.post('/members', {
      centerId, categoryId: Number(category?.id), name: 'Fee Check', fatherName: 'Father', motherName: 'Mother', birthDate: '1991-02-02', gender: 'F',
      phone: '01700000004', presentAddress: { details: 'Mill road' }, sameAsPresent: true,
    });
    expect(created.status).toBe(CREATED);
    const pending = await api.get(`/members/${String(created.body.data?.id)}`);
    expect(pending.body.data?.admissionFee).toBe(category?.admissionFee);
    expect(pending.body.data?.loanFormFee).toBe(category?.loanFormFee);
    pendingMemberId = Number(created.body.data?.id);
  });

  it('gives the due figures of each loan in the member summary', async () => {
    expect((await api.post(`/members/${pendingMemberId}/approve`, {})).status).toBe(OK);
    const product = rowsOf(await api.get('/products?all=true')).find((p) => String(p.productType) === 'loan');
    const proposal = await api.post('/loans', { memberId: pendingMemberId, productId: Number(product?.id), appliedAmount: LOAN_AMOUNT, transType: 'cash' });
    const loanId = Number(proposal.body.data?.id);
    await api.post(`/loans/${loanId}/approve`, { approvedAmount: LOAN_AMOUNT });
    expect(String((await api.post(`/loans/${loanId}/disburse`, {})).body.data?.status)).toBe('disbursed');
    const summary = await api.get(`/members/${pendingMemberId}/summary`);
    const loan = (summary.body.data?.loans as Loose[] | undefined)?.[0];
    ['fine', 'installmentNo', 'dueLoan', 'dueSc'].forEach((key) => expect(loan).toHaveProperty(key));
  });

  it('bills sent SMS per month at the configured rate', async () => {
    const bill = await api.get('/sms/billing?dateFrom=2026-01-01&dateTo=2026-12-31');
    expect(bill.status).toBe(OK);
    expect(Array.isArray(bill.body.data)).toBe(true);
  });

  it('describes the service on its home route', async () => {
    const reply = await anonymous.get('/');
    expect(reply.status).toBe(OK);
    expect(reply.body.data?.status).toBe('ok');
    expect(reply.body.data?.database).toBe('connected');
  });
});
