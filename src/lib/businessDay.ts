import { and, desc, eq } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.js';
import { businessDays } from '../db/schema/index.js';
import { rule } from './errors.js';

export type BusinessDay = typeof businessDays.$inferSelect;

export async function openDay(tx: DbOrTx, officeId: number): Promise<BusinessDay | undefined> {
  const [day] = await tx.select().from(businessDays).where(and(eq(businessDays.officeId, officeId), eq(businessDays.status, 'open')));
  return day;
}

/** The open business day of the office, or a 422 when the day has not been started. */
export async function requireOpenDay(tx: DbOrTx, officeId: number): Promise<BusinessDay> {
  const day = await openDay(tx, officeId);
  if (!day) throw rule('DAY_NOT_OPEN', 'Work day is not started for this office. Run "Start Work Process" first.');
  return day;
}

/** Transactions cannot be changed after the day's ledger has been posted. */
export async function requireUnpostedDay(tx: DbOrTx, officeId: number): Promise<BusinessDay> {
  const day = await requireOpenDay(tx, officeId);
  if (day.ledgerPostedAt) throw rule('ALREADY_POSTED', 'The ledger is already posted for this day.');
  return day;
}

export async function lastClosedDay(officeId: number, tx: DbOrTx = db): Promise<BusinessDay | undefined> {
  const [day] = await tx
    .select()
    .from(businessDays)
    .where(and(eq(businessDays.officeId, officeId), eq(businessDays.status, 'closed')))
    .orderBy(desc(businessDays.businessDate))
    .limit(1);
  return day;
}
