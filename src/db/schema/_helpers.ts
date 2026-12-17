import { bigint, boolean, date, integer, numeric, text, timestamp } from 'drizzle-orm/pg-core';

const MONEY_PRECISION = 18;
const RATE_PRECISION = 9;
const FACTOR_PRECISION = 12;
const QUANTITY_PRECISION = 12;
const CENTS = 2;
const RATE_SCALE = 4;
const FACTOR_SCALE = 6;
const MONEY = { precision: MONEY_PRECISION, scale: CENTS } as const;
const RATE = { precision: RATE_PRECISION, scale: RATE_SCALE } as const;
const FACTOR = { precision: FACTOR_PRECISION, scale: FACTOR_SCALE } as const;
const QUANTITY = { precision: QUANTITY_PRECISION, scale: CENTS } as const;

export const id = () => bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
export const ref = (name: string) => bigint(name, { mode: 'number' });
export const money = (name: string) => numeric(name, MONEY).notNull().default('0');
export const rate = (name: string) => numeric(name, RATE).notNull().default('0');
export const factor = (name: string) => numeric(name, FACTOR).notNull().default('0');
export const qty = (name: string) => numeric(name, QUANTITY).notNull().default('0');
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
