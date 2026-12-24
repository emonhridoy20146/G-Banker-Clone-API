import { parseArgs } from 'node:util';
import { pool } from '../src/db/client.js';
import { seed } from '../src/db/seed.js';

/**
 * Creates an organisation (NGO) from the command line, e.g. on a VPS:
 *   ORG_ADMIN_PASSWORD='…' npm run org:create -- --code NGO2 --name "Second NGO" --admin admin
 * The password is read from ORG_ADMIN_PASSWORD so it does not stay in the shell history.
 */
const { values } = parseArgs({
  options: {
    code: { type: 'string' },
    name: { type: 'string' },
    admin: { type: 'string', default: 'admin' },
    'head-office-code': { type: 'string' },
    'head-office-name': { type: 'string' },
    address: { type: 'string' },
  },
});

const main = async (): Promise<void> => {
  const password = process.env.ORG_ADMIN_PASSWORD ?? '';
  if (!values.code || !values.name || !password) {
    throw new Error('Usage: ORG_ADMIN_PASSWORD=… npm run org:create -- --code CODE --name "Name" [--admin admin] [--head-office-code 100000] [--head-office-name "…"] [--address "…"]');
  }
  const created = await seed({
    orgCode: values.code, orgName: values.name, adminUsername: values.admin, adminPassword: password, address: values.address ?? null,
    headOfficeCode: values['head-office-code'], headOfficeName: values['head-office-name'] ?? values.name, starterBranch: false,
  });
  console.log(`Organisation ${values.code} created (id ${created.orgId}). Sign in with organisation code ${values.code} and user "${created.adminUsername}".`);
};

try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
