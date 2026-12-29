import { getTableColumns } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { isDate } from './dates.js';
import { m } from './money.js';

const MONEY_SCALE = 2;
/**
 * A time of day: hours and minutes, optionally seconds.
 * Example: "09:30" and "09:30:15" are accepted; "9:30" and "09.30" are rejected.
 * https://regex101.com/?regex=%5E%5Cd%7B2%7D%3A%5Cd%7B2%7D(%3A%5Cd%7B2%7D)%3F%24&testString=09%3A30
 */
const TIME = /^\d{2}:\d{2}(:\d{2})?$/;
/**
 * A plain decimal number, optionally negative.
 * Example: "1500", "-2.50" and "0.0125" are accepted; "1,500" and "1e3" are rejected.
 * https://regex101.com/?regex=%5E-%3F%5Cd%2B(%5C.%5Cd%2B)%3F%24&testString=-2.50
 */
const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;
const BOOL_TEXT: Readonly<Record<string, boolean>> = { true: true, false: false };

const emptyToNull = (v: unknown) => (v === '' || v === undefined ? null : v);

export const zId = z.coerce.number().int().positive();
export const zOptId = z.preprocess(emptyToNull, z.coerce.number().int().positive().nullable());
export const zText = z.string().trim().min(1, 'Required');
export const zOptText = z.preprocess(emptyToNull, z.string().trim().nullable());
export const zDate = z.string().refine(isDate, 'Invalid date (YYYY-MM-DD)');
export const zOptDate = z.preprocess(emptyToNull, zDate.nullable());
export const zTime = z.string().regex(TIME, 'Invalid time (HH:mm)');
export const zInt = z.coerce.number().int();
export const zBool = z.preprocess((v) => (typeof v === 'string' && v in BOOL_TEXT ? BOOL_TEXT[v] : v), z.boolean());
/** Decimal accepted as number or string; normalised to a string with `scale` decimals. */
export const zDecimal = (scale = MONEY_SCALE, allowNegative = false) =>
  z
    .union([z.number(), z.string().trim().regex(DECIMAL_TEXT, 'Invalid number')])
    .transform((v) => (scale === MONEY_SCALE ? m(v) : Number(v).toFixed(scale)))
    .refine((v) => allowNegative || Number(v) >= 0, 'Must not be negative');
export const zMoney = zDecimal(MONEY_SCALE);

const SESSION_OFFICE_KEY = 'officeId';
const AUDIT = new Set(['id', 'orgId', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy']);

/** Field schema for each Drizzle column type; anything else is trimmed text. */
const FIELD_OF_TYPE: Readonly<Record<string, (scale: number) => z.ZodType>> = {
  PgNumeric: (scale) => zDecimal(scale),
  PgBigInt53: () => zInt,
  PgInteger: () => zInt,
  PgBoolean: () => zBool,
  PgDateString: () => zDate,
  PgDate: () => zDate,
  PgTime: () => zTime,
  PgTimestamp: () => z.coerce.date(),
  PgTimestampString: () => z.coerce.date(),
  PgJsonb: () => z.unknown(),
  PgArray: () => z.array(z.string()),
};

export interface AutoSchemaOptions {
  /** Column keys that the client may not set. */
  omit?: string[];
  /** Column keys that are required even though the column is nullable / has a default. */
  required?: string[];
  /** Column keys that are optional even though the column is NOT NULL without default (filled by the server). */
  optional?: string[];
  /** Replace the generated field schema. */
  overrides?: Record<string, z.ZodType>;
}

/**
 * Builds a Zod object schema from a Drizzle table: one field per column (camelCase key), typed from the
 * column type. Audit columns and `orgId` are never accepted from the client. `officeId` is always optional: many
 * forms have no office field, and the CRUD layer then uses the session office (create) or keeps the row's (update).
 */
export function autoSchema(table: PgTable, opts: AutoSchemaOptions = {}) {
  const omit = new Set([...(opts.omit ?? []), ...AUDIT]);
  const fieldOf = (key: string, col: ReturnType<typeof getTableColumns>[string]): z.ZodType => {
    const override = opts.overrides?.[key];
    if (override) return override;
    const scale = (col as unknown as { scale?: number }).scale ?? MONEY_SCALE;
    const field = FIELD_OF_TYPE[col.columnType]?.(scale) ?? z.string().trim();
    const required = opts.required?.includes(key) || (col.notNull && !col.hasDefault && key !== SESSION_OFFICE_KEY && !opts.optional?.includes(key));
    if (required) return col.columnType === 'PgText' ? (field as z.ZodString).min(1, 'Required') : field;
    // NOT NULL but optional (it has a default, or the server fills it): null/empty means "not given".
    if (col.notNull) return z.preprocess((v) => (v === '' || v === null ? undefined : v), field.optional());
    return z.preprocess(emptyToNull, field.nullable()).optional();
  };
  const shape: Record<string, z.ZodType> = Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => !omit.has(key))
      .map(([key, col]) => [key, fieldOf(key, col)]),
  );
  return z.object(shape);
}

export { z };
