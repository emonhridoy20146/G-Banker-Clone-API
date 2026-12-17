import { beforeAll, describe, expect, it } from 'vitest';
import { adminAtBranch, OK, rowsOf, type Client, type Json, type Loose } from './helpers.js';

const DATE_FROM = '2026-12-01';
const DATE_TO = '2026-12-31';
const YEAR = 2026;
const MONTH = 12;
const WEEK = 49;
const DEEPEST_ACCOUNT_LEVEL = 5;

let api: Client;
let officeId: number;
let memberId: number;

/** A sample value for each required report parameter. */
const sampleOf = (): Readonly<Record<string, string | number>> => ({
  officeId, memberId, dateFrom: DATE_FROM, dateTo: DATE_TO, date: DATE_TO, year: YEAR, month: MONTH, quarter: 'Q4', halfYear: 'July-December', accLevel: DEEPEST_ACCOUNT_LEVEL, week: WEEK,
});

const paramsFor = (report: Loose): Json => {
  const params = report.params as unknown as Loose[];
  const sample = sampleOf();
  return Object.fromEntries(params.filter((p) => String(p.key) in sample).map((p) => [String(p.key), sample[String(p.key)]]));
};

beforeAll(async () => {
  ({ api, officeId } = await adminAtBranch());
  memberId = Number(rowsOf(await api.get('/members?all=true'))[0]?.id ?? 1);
});

describe('report catalog', () => {
  it('has a layout for every catalogued report', async () => {
    const reports = rowsOf(await api.get('/reports'));
    expect(reports.length).toBeGreaterThan(0);
    expect(reports.filter((r) => String(r.implemented) !== 'true').map((r) => String(r.slug))).toEqual([]);
  });

  it('runs every report with sample parameters', async () => {
    const reports = rowsOf(await api.get('/reports'));
    const results = await Promise.all(reports.map(async (r) => ({ slug: String(r.slug), reply: await api.post(`/reports/${String(r.slug)}/run`, { params: paramsFor(r) }) })));
    const failed = results.filter((x) => x.reply.status !== OK).map((x) => `${x.slug}: ${x.reply.status} ${JSON.stringify(x.reply.body.error)}`);
    expect(failed).toEqual([]);
  });
});
