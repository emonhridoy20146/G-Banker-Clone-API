import { bigint, boolean, date, integer, numeric, text, timestamp } from 'drizzle-orm/pg-core';

export const id = () => bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
export const ref = (name: string) => bigint(name, { mode: 'number' });
export const money = (name: string) => numeric(name, { precision: 18, scale: 2 }).notNull().default('0');
export const rate = (name: string) => numeric(name, { precision: 9, scale: 4 }).notNull().default('0');
export const factor = (name: string) => numeric(name, { precision: 12, scale: 6 }).notNull().default('0');
export const qty = (name: string) => numeric(name, { precision: 12, scale: 2 }).notNull().default('0');
export const int0 = (name: string) => integer(name).notNull().default(0);
export const flag = (name: string, def = false) => boolean(name).notNull().default(def);
export const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Audit columns present on every table. */
export const audit = () => ({
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: ref('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedBy: ref('updated_by'),
});

export { bigint, boolean, date, integer, numeric, text, timestamp };
