import { Decimal } from 'decimal.js';

export type Numeric = string | number | Decimal;

export const D = (v: Numeric | null | undefined): Decimal => new Decimal(v ?? 0);
/** Fixed 2-decimal string, the wire and database format of money. */
const CENTS = 2;
export const m = (v: Numeric | null | undefined): string => D(v).toDecimalPlaces(CENTS, Decimal.ROUND_HALF_UP).toFixed(CENTS);
export const sum = (values: (Numeric | null | undefined)[]): Decimal => values.reduce<Decimal>((a, v) => a.plus(D(v)), new Decimal(0));
export const isZero = (v: Numeric | null | undefined): boolean => D(v).isZero();
export const gt = (a: Numeric, b: Numeric): boolean => D(a).gt(D(b));
export const min = (a: Numeric, b: Numeric): Decimal => Decimal.min(D(a), D(b));
export { Decimal };
