import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { TEST_ENV } from './env.js';

/** Rebuilds the test database from the migrations and seeds it, once per test run. */
export default async function setup(): Promise<void> {
  if (!new URL(TEST_ENV.DATABASE_URL as string).pathname.toLowerCase().includes('test')) {
    throw new Error('Refusing to reset a database whose name does not contain "test". Set TEST_DATABASE_URL.');
  }
  const client = new pg.Client({ connectionString: TEST_ENV.DATABASE_URL });
  await client.connect();
  await client.query('drop schema if exists public cascade');
  await client.query('drop schema if exists drizzle cascade');
  await client.query('create schema public');
  await client.end();
  const env = { ...process.env, ...TEST_ENV };
  execFileSync('npx', ['tsx', 'src/db/migrate.ts'], { env, stdio: 'inherit' });
  execFileSync('npx', ['tsx', 'src/db/seed.ts', '--demo'], { env, stdio: 'inherit' });
}
