/** Date helpers that work on plain `YYYY-MM-DD` strings (no time zone surprises). */

const ISO_DATE_LENGTH = 10;
const YEAR_END = 4;
const MONTH_START = 5;
const MONTH_END = 7;
const DAY_START = 8;
const DAY_MS = 86_400_000;
/**
 * A calendar date written as year-month-day.
 * Example: "2026-12-17" is accepted; "17-12-2026" and "2026-12-7" are rejected.
 * https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2026-12-17
 */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const toUtc = (d: string): Date => new Date(`${d}T00:00:00Z`);
const fmt = (d: Date): string => d.toISOString().slice(0, ISO_DATE_LENGTH);

export const addDays = (d: string, n: number): string => {
  const x = toUtc(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmt(x);
};

export const addMonths = (d: string, n: number): string => {
  const x = toUtc(d);
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + n);
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return fmt(x);
};

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (d: string): number => toUtc(d).getUTCDay();
export const weekdayName = (d: string): string =>
  ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekday(d)] as string;
export const yearOf = (d: string): number => Number(d.slice(0, YEAR_END));
export const monthOf = (d: string): number => Number(d.slice(MONTH_START, MONTH_END));
export const monthStart = (d: string): string => `${d.slice(0, DAY_START)}01`;
export const monthEnd = (d: string): string => {
  const x = toUtc(d);
  return fmt(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)));
};
export const yearStart = (d: string): string => `${d.slice(0, YEAR_END)}-01-01`;
export const today = (): string => fmt(new Date());
export const diffDays = (a: string, b: string): number => Math.round((toUtc(a).getTime() - toUtc(b).getTime()) / DAY_MS);
export const isDate = (s: unknown): s is string => typeof s === 'string' && ISO_DATE.test(s) && !Number.isNaN(toUtc(s).getTime());
