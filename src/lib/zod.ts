import { getTableColumns } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { isDate } from './dates.js';
import { m } from './money.js';

const emptyToNull = (v: unknown) => (v === '' || v === undefined ? null : v);

export const zId = z.coerce.number().int().positive();
export const zOptId = z.preprocess(emptyToNull, z.coerce.number().int().positive().nullable());
export const zText = z.string().trim().min(1, 'Required');
export const zOptText = z.preprocess(emptyToNull, z.string().trim().nullable());
export const zDate = z.string().refine(isDate, 'Invalid date (YYYY-MM-DD)');
export const zOptDate = z.preprocess(emptyToNull, zDate.nullable());
export const zTime = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Invalid time (HH:mm)');
export const zInt = z.coerce.number().int();
export const zBool = z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean());
/** Decimal accepted as number or string; normalised to a string with `scale` decimals. */
export const zDecimal = (scale = 2, allowNegative = false) =>
  z
    .union([z.number(), z.string().trim().regex(/^-?\d+(\.\d+)?$/, 'Invalid number')])
    .transform((v) => (scale === 2 ? m(v) : Number(v).toFixed(scale)))
    .refine((v) => allowNegative || Number(v) >= 0, 'Must not be negative');
export const zMoney = zDecimal(2);

const AUDIT = new Set(['id', 'orgId', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy']);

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
 * column type. Audit columns and `orgId` are never accepted from the client.
 */
export function autoSchema(table: PgTable, opts: AutoSchemaOptions = {}) {
  const shape: Record<string, z.ZodType> = {};
  const omit = new Set([...(opts.omit ?? []), ...AUDIT]);
  for (const [key, col] of Object.entries(getTableColumns(table))) {
    if (omit.has(key)) continue;
    const override = opts.overrides?.[key];
    let field: z.ZodType;
    const scale = (col as unknown as { scale?: number }).scale ?? 2;
    switch (col.columnType) {
      case 'PgNumeric':
        field = zDecimal(scale);
        break;
      case 'PgBigInt53':
      case 'PgInteger':
        field = zInt;
        break;
      case 'PgBoolean':
        field = zBool;
        break;
      case 'PgDateString':
      case 'PgDate':
        field = zDate;
        break;
      case 'PgTime':
        field = zTime;
        break;
      case 'PgTimestamp':
      case 'PgTimestampString':
        field = z.coerce.date();
        break;
      case 'PgJsonb':
        field = z.any();
        break;
      case 'PgArray':
        field = z.array(z.string());
        break;
      default:
        field = z.string().trim();
    }
    const required = opts.required?.includes(key) || (col.notNull && !col.hasDefault && !opts.optional?.includes(key));
    if (override) {
      shape[key] = override;
    } else if (required) {
      shape[key] = col.columnType === 'PgText' ? (field as z.ZodString).min(1, 'Required') : field;
    } else if (col.notNull) {
      // NOT NULL with a default: optional, but null/empty means "use the default".
      shape[key] = z.preprocess((v) => (v === '' || v === null ? undefined : v), field.optional());
    } else {
      shape[key] = z.preprocess(emptyToNull, field.nullable()).optional();
    }
  }
  return z.object(shape);
}

export { z };
