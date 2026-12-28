import { beforeAll, describe, expect, it } from 'vitest';
import { ROLE_NAMES } from '../src/db/seed-data/roles.js';
import { adminAtBranch, CREATED, FORBIDDEN, OK, rowsOf, signIn, type Client } from './helpers.js';

const PASSWORD = 'Role@Check123';

let api: Client;
let officeId: number;
let roleIds: Map<string, number>;

/** Creates a user of the role and signs in with it at the branch. */
const userOf = async (roleName: string, username: string): Promise<Client> => {
  const created = await api.post('/users', { username, fullName: roleName, roleId: roleIds.get(roleName), password: PASSWORD, officeId });
  expect(created.status).toBe(CREATED);
  return signIn(username, PASSWORD, officeId);
};

beforeAll(async () => {
  ({ api, officeId } = await adminAtBranch());
  roleIds = new Map(rowsOf(await api.get('/roles?all=true')).map((r) => [String(r.name), Number(r.id)]));
});

describe('seeded roles', () => {
  it('lists the fourteen roles of the user form, sorted by name', async () => {
    const names = rowsOf(await api.get('/roles?all=true')).map((r) => String(r.name));
    expect(names.filter((name) => (ROLE_NAMES as readonly string[]).includes(name))).toEqual([...ROLE_NAMES]);
  });

  it('gives every role a menu it can sign in to', async () => {
    const menus = await Promise.all(
      ROLE_NAMES.map(async (name, index) => {
        const client = await userOf(name, `role.user.${index}`);
        const menu = await client.get('/auth/menu');
        expect(menu.status).toBe(OK);
        return (menu.body.data as unknown as unknown[]).length;
      }),
    );
    menus.forEach((count) => expect(count).toBeGreaterThan(0));
  });

  it('lets an operator enter members but not change products or users', async () => {
    const operator = await userOf('Operator', 'role.operator');
    expect((await operator.get('/members')).status).toBe(OK);
    expect((await operator.get('/products')).status).toBe(OK);
    expect((await operator.post('/products', { code: '98.98', name: 'Not allowed', productType: 'loan' })).status).toBe(FORBIDDEN);
    expect((await operator.get('/users')).status).toBe(FORBIDDEN);
  });

  it('lets a PKSF user run reports and nothing else', async () => {
    const pksf = await userOf('PKSF User', 'role.pksf');
    expect((await pksf.get('/reports')).status).toBe(OK);
    expect(rowsOf(await pksf.get('/reports')).length).toBeGreaterThan(0);
    expect((await pksf.get('/members')).status).toBe(FORBIDDEN);
  });

  it('lets HO IT manage users', async () => {
    const it = await userOf('HO IT', 'role.hoit');
    expect((await it.get('/users')).status).toBe(OK);
  });
});
