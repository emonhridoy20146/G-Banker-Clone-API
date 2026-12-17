import { beforeAll, describe, expect, it } from 'vitest';
import { adminAtBranch, CREATED, OK, rowsOf, type Client } from './helpers.js';

const FRIDAY = 5;
const NEW_LOGIN = 'shape.check';
const NEW_LOGIN_SECRET = 'Shape@Check9';

let api: Client;

beforeAll(async () => {
  ({ api } = await adminAtBranch());
});

describe('response shapes the web app relies on', () => {
  it('publishes an OpenAPI document of the mounted routes', async () => {
    const reply = await api.get('/openapi.json');
    expect(reply.status).toBe(OK);
    const paths = (reply.body as { paths: Record<string, Record<string, unknown>> }).paths;
    expect(Object.keys(paths['/api/v1/write-offs/{loanId}/recoveries'] ?? {})).toEqual(['get', 'post']);
    expect(paths['/api/v1/members']?.get).toBeDefined();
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
});
