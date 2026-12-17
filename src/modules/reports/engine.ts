import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { D, m } from '../../lib/money.js';

export type Row = Record<string, unknown>;
export type ColumnType = 'text' | 'money' | 'number' | 'date';

export interface Column {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  type?: ColumnType;
  /** Money columns are totalled by default; set `false` for balances that must not be added up, `true` for counts that should. */
  total?: boolean;
  children?: Column[];
}

export interface ReportGroup {
  label?: string;
  rows: Row[];
  totals?: Row;
  totalLabel?: string;
}

export interface ReportBody {
  lines?: string[];
  columns: Column[];
  groups: ReportGroup[];
  totals?: Row;
  totalLabel?: string;
  signatures?: string[];
}

/** Everything a report needs: who asks, which offices are covered and the validated parameters. */
export interface ReportScope {
  ctx: Ctx;
  officeIds: number[];
  params: Record<string, string>;
  /** The transaction date of the session office (default for date parameters). */
  businessDate: string;
}

export type ReportBuilder = (scope: ReportScope) => Promise<ReportBody>;

// ---- column helpers ------------------------------------------------------------------------------------------
export const text = (key: string, label: string): Column => ({ key, label, align: 'left', type: 'text' });
export const date = (key: string, label: string): Column => ({ key, label, align: 'center', type: 'date' });
export const money = (key: string, label: string, total = true): Column => ({ key, label, align: 'right', type: 'money', total });
export const num = (key: string, label: string, total = false): Column => ({ key, label, align: 'right', type: 'number', total });
export const band = (key: string, label: string, children: Column[]): Column => ({ key, label, align: 'center', children });

const leaves = (columns: Column[]): Column[] => columns.flatMap((c) => (c.children ? leaves(c.children) : [c]));

// ---- SQL helpers ---------------------------------------------------------------------------------------------
export const idList = (ids: number[]): SQL => sql.join(ids.map((id) => sql`${id}`), sql`, `);
export const query = async (q: SQL): Promise<Row[]> => (await db.execute(q) as unknown as { rows: Row[] }).rows;
/** Optional equality filter: nothing when the parameter was left empty. */
export const optional = (column: SQL, value: string | undefined): SQL => (value ? sql` and ${column} = ${Number(value)}` : sql``);

// ---- table builder -------------------------------------------------------------------------------------------
export interface TableSpec {
  columns: Column[];
  rows: Row[];
  /** Row key that holds the group heading; rows must arrive ordered by it. */
  groupBy?: string;
  groupTotalLabel?: string;
  totalLabel?: string;
  lines?: string[];
  signatures?: string[];
  /** Adds a running serial column value (`sl`) inside each group. */
  serial?: boolean;
}

const formatRow = (row: Row, cols: Column[]): Row => ({
  ...row,
  ...Object.fromEntries(cols.filter((c) => c.type === 'money').map((c) => [c.key, m((row[c.key] ?? 0) as string)])),
});

const totalsOf = (rows: Row[], cols: Column[]): Row =>
  Object.fromEntries(
    cols
      .filter((c) => c.total)
      .map((c) => {
        const total = rows.reduce((a, r) => a.plus((r[c.key] ?? 0) as string), D(0));
        return [c.key, c.type === 'money' ? m(total) : total.toNumber()];
      }),
  );

/** Turns flat rows into the report shape: optional groups, money formatting, group totals and a grand total. */
export function table(spec: TableSpec): ReportBody {
  const cols = leaves(spec.columns);
  const rows = spec.rows.map((r) => formatRow(r, cols));
  const hasTotals = cols.some((c) => c.total);
  const labels = spec.groupBy ? [...new Set(rows.map((r) => String(r[spec.groupBy as string] ?? '')))] : [undefined];
  const groups = labels.map((label): ReportGroup => {
    const mine = (label === undefined ? rows : rows.filter((r) => String(r[spec.groupBy as string] ?? '') === label)).map((r, i) => (spec.serial ? { sl: i + 1, ...r } : r));
    return { label, rows: mine, ...(hasTotals && label !== undefined ? { totals: totalsOf(mine, cols), totalLabel: spec.groupTotalLabel ?? 'Sub Total' } : {}) };
  });
  return {
    lines: spec.lines,
    columns: spec.columns,
    groups,
    ...(hasTotals ? { totals: totalsOf(rows, cols), totalLabel: spec.totalLabel ?? 'Grand Total' } : {}),
    signatures: spec.signatures,
  };
}

export const SL: Column = { key: 'sl', label: 'SL', align: 'center', type: 'number' };
export const flatColumns = leaves;
