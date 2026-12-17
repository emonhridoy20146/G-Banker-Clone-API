import { drizzle } from 'drizzle-orm/node-postgres';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { env } from '../config/env.js';
import * as schema from './schema/index.js';

const POOL_SIZE = 10;

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  ssl: env.databaseSsl ? { rejectUnauthorized: true } : undefined,
  max: POOL_SIZE,
});

export const db = drizzle(pool, { schema });

export type Db = typeof db;
export type Tx = PgTransaction<NodePgQueryResultHKT, typeof schema, ExtractTablesWithRelations<typeof schema>>;
/** Either the root connection or an open transaction. */
export type DbOrTx = Db | Tx;

export { schema };
