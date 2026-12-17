/** Date helpers that work on plain `YYYY-MM-DD` strings (no time zone surprises). */

const toUtc = (d: string): Date => new Date(`${d}T00:00:00Z`);
const fmt = (d: Date): string => d.toISOString().slice(0, 10);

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
export const yearOf = (d: string): number => Number(d.slice(0, 4));
export const monthOf = (d: string): number => Number(d.slice(5, 7));
export const monthStart = (d: string): string => `${d.slice(0, 8)}01`;
export const monthEnd = (d: string): string => {
  const x = toUtc(d);
  return fmt(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)));
};
export const yearStart = (d: string): string => `${d.slice(0, 4)}-01-01`;
export const today = (): string => fmt(new Date());
export const diffDays = (a: string, b: string): number => Math.round((toUtc(a).getTime() - toUtc(b).getTime()) / 86400000);
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toUtc(s).getTime());
