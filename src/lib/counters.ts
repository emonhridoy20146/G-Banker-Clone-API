import { sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/client.js';
import { counters } from '../db/schema/index.js';

/** Atomically increments and returns a named serial. Call inside the business transaction. */
export async function nextCounter(tx: DbOrTx, orgId: number, scope: string, key: string): Promise<number> {
  const [row] = await tx
    .insert(counters)
    .values({ orgId, scope, key, value: 1 })
    .onConflictDoUpdate({ target: [counters.orgId, counters.scope, counters.key], set: { value: sql`${counters.value} + 1` } })
    .returning({ value: counters.value });
  return (row as { value: number }).value;
}

/** Reads the next value without consuming it (for "next code" previews). */
export async function peekCounter(tx: DbOrTx, orgId: number, scope: string, key: string): Promise<number> {
  const [row] = await tx
    .select({ value: counters.value })
    .from(counters)
    .where(sql`${counters.orgId} = ${orgId} and ${counters.scope} = ${scope} and ${counters.key} = ${key}`);
  return (row?.value ?? 0) + 1;
}
