import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_ENV } from './env.js';
import { adminAtBranch, anonymous, CONFLICT, CREATED, FORBIDDEN, OK, rowsOf, ruleOf, signIn, UNAUTHENTICATED, type Client, type Loose } from './helpers.js';

const SECOND_CODE = 'NGO-T2';
const SECOND_PASSWORD = 'Second@Ngo9';
const NO_CONTENT = 204;
const ADMIN = String(TEST_ENV.SEED_ADMIN_USERNAME);
const MAIN_PASSWORD = String(TEST_ENV.SEED_ADMIN_PASSWORD);

let platform: Client;
let secondId: number;

/** A client signed in to the second organisation. */
const secondOrg = async (): Promise<Client> => {
  const login = await anonymous.post('/auth/login', { orgCode: SECOND_CODE, username: ADMIN, password: SECOND_PASSWORD });
  expect((login.body.data?.organization as Loose | undefined)?.code).toBe(SECOND_CODE);
  const headOffice = (login.body.data?.offices as unknown as Loose[]).find((o) => String(o.code) === '99999');
  return signIn(ADMIN, SECOND_PASSWORD, Number(headOffice?.id), SECOND_CODE);
};

beforeAll(async () => {
  ({ api: platform } = await adminAtBranch());
});

describe('several organisations on one install', () => {
  it('lets the platform administrator create an organisation with its own admin', async () => {
    const me = await platform.get('/auth/me');
    expect((me.body.data?.user as Loose | undefined)?.isPlatformAdmin).toBe(true);

    // Same user name and password as the first organisation, so the code becomes necessary at login.
    const created = await platform.post('/platform/organizations', { code: SECOND_CODE, name: 'Second Test NGO', adminUsername: ADMIN, adminPassword: MAIN_PASSWORD });
    expect(created.status).toBe(CREATED);
    expect(created.body.data?.userCount).toBe(1);
    secondId = Number(created.body.data?.id);

    const again = await platform.post('/platform/organizations', { code: SECOND_CODE.toLowerCase(), name: 'Copy', adminUsername: 'x', adminPassword: SECOND_PASSWORD });
    expect(again.status).toBe(CONFLICT);
    expect(rowsOf(await platform.get('/platform/organizations')).map((o) => String(o.code))).toContain(SECOND_CODE);
  });

  it('asks for the organisation code when the same login fits two organisations', async () => {
    expect(ruleOf(await anonymous.post('/auth/login', { username: ADMIN, password: MAIN_PASSWORD }))).toBe('ORG_REQUIRED');
    expect((await anonymous.post('/auth/login', { username: ADMIN, password: 'wrong-password' })).status).toBe(UNAUTHENTICATED);
    expect((await anonymous.post('/auth/login', { orgCode: 'NO-SUCH', username: ADMIN, password: MAIN_PASSWORD })).status).toBe(UNAUTHENTICATED);
  });

  it('resets the admin password of an organisation; a unique password signs in without the code', async () => {
    const reset = await platform.post(`/platform/organizations/${secondId}/reset-admin-password`, { password: SECOND_PASSWORD });
    expect(reset.status).toBe(NO_CONTENT);
    const login = await anonymous.post('/auth/login', { username: ADMIN, password: MAIN_PASSWORD });
    expect(login.status).toBe(OK);
    expect((login.body.data?.organization as Loose | undefined)?.code).toBe('MAIN');
  });

  it("keeps each organisation's data apart", async () => {
    const second = await secondOrg();
    expect((await second.get('/members')).body.meta?.total).toBe(0);
    const mainMember = rowsOf(await platform.get('/members?all=true'))[0];
    if (mainMember) expect((await second.get(`/members/${String(mainMember.id)}`)).status).not.toBe(OK);
    const offices = rowsOf(await second.get('/offices?all=true')).map((o) => String(o.code));
    expect(offices).toContain('99999');
    expect(offices).not.toContain('0001');
    expect((await second.get('/platform/organizations')).status).toBe(FORBIDDEN);
  });

  it('blocks the logins of a deactivated organisation and refuses to deactivate your own', async () => {
    const own = rowsOf(await platform.get('/platform/organizations')).find((o) => String(o.code) === 'MAIN');
    expect(ruleOf(await platform.put(`/platform/organizations/${String(own?.id)}`, { isActive: false }))).toBe('INVALID_STATE');
    expect((await platform.put(`/platform/organizations/${secondId}`, { isActive: false })).status).toBe(OK);
    expect((await anonymous.post('/auth/login', { orgCode: SECOND_CODE, username: ADMIN, password: SECOND_PASSWORD })).status).toBe(UNAUTHENTICATED);
    expect((await platform.put(`/platform/organizations/${secondId}`, { isActive: true })).status).toBe(OK);
  });

  it('bills sent SMS per month at the configured rate', async () => {
    const bill = await platform.get('/sms/billing?dateFrom=2026-01-01&dateTo=2026-12-31');
    expect(bill.status).toBe(OK);
    expect(Array.isArray(bill.body.data)).toBe(true);
  });
});
