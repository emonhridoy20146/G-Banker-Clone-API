import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { env } from '../config/env.js';
import { databaseLabel, isEntryPoint } from '../lib/entry.js';
import { db, pool } from './client.js';

export async function runMigrations(): Promise<void> {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)) });
}

async function main(): Promise<void> {
  try {
    await runMigrations();
    console.log(`Migrations applied to ${databaseLabel(env.DATABASE_URL)}.`);
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (isEntryPoint(import.meta.url)) void main();
