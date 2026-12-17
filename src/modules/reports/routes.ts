import { and, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { catalogPages, catalogReports, type CatalogReport, type ReportParam } from '../../catalog.js';
import { db } from '../../db/client.js';
import { offices, organizations } from '../../db/schema/index.js';
import { lastClosedDay, openDay } from '../../lib/businessDay.js';
import { ctxOf, type Ctx } from '../../lib/context.js';
import { isDate, today } from '../../lib/dates.js';
import { fieldError, forbidden, notFound, notImplemented } from '../../lib/errors.js';
import { officeScope } from '../../lib/permissions.js';
import { ACCOUNTING_REPORTS } from './accounting.js';
import { DEFAULT_REPORTS } from './defaults.js';
import type { ReportBuilder, ReportScope } from './engine.js';
import { sendReportFile } from './export.js';
import { OPERATIONAL_REPORTS } from './operational.js';

const BUILDERS: Record<string, ReportBuilder> = { ...DEFAULT_REPORTS, ...OPERATIONAL_REPORTS, ...ACCOUNTING_REPORTS };
const DEFAULT_SIGNATURES = ['Prepared By', 'Checked By', 'Approved By'];
/** Office pickers of the report forms, most specific first. */
const OFFICE_PARAMS = ['officeId', 'areaId', 'zoneId', 'headOfficeId'];
const NUMERIC_PARAMS = new Set(['centerId', 'memberId', 'productId', 'employeeId', 'year', 'month', 'noteId', ...OFFICE_PARAMS]);

export const reportsRouter = Router();

const builderOf = (report: CatalogReport): ReportBuilder | undefined => BUILDERS[report.slug] ?? (report.aliasOf ? BUILDERS[report.aliasOf] : undefined);
const pageKeysOf = (slug: string): string[] => catalogPages.filter((p) => p.reportSlug === slug).map((p) => p.key);
const mayOpen = (ctx: Ctx, slug: string): boolean => ctx.isSuperAdmin || pageKeysOf(slug).some((key) => ctx.permissions.has(key));

reportsRouter.get('/', (req, res) => {
  const ctx = ctxOf(req);
  const data = catalogReports.filter((r) => mayOpen(ctx, r.slug)).map((r) => ({ ...r, implemented: !!builderOf(r) }));
  res.json({ data, meta: { page: 1, pageSize: data.length, total: data.length } });
});

reportsRouter.get('/:slug', (req, res) => {
  const ctx = ctxOf(req);
  const report = catalogReports.find((r) => r.slug === req.params.slug);
  if (!report) throw notFound('Report');
  if (!mayOpen(ctx, report.slug)) throw forbidden();
  res.json({ data: { ...report, implemented: !!builderOf(report) } });
});

const problemWith = (param: ReportParam, value: string | undefined): string | undefined => {
  if (!value) return param.required ? `${param.label} is required` : undefined;
  if (param.type === 'date' && !isDate(value)) return `${param.label} must be a date (YYYY-MM-DD)`;
  if (NUMERIC_PARAMS.has(param.key) && !Number.isFinite(Number(value))) return `${param.label} is not valid`;
  return undefined;
};

/** Report parameters as plain strings, checked against the report's definition in the catalog. */
function readParams(report: CatalogReport, raw: Record<string, unknown>): Record<string, string> {
  const params = Object.fromEntries(
    Object.entries(raw)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)]),
  );
  const details = report.params.flatMap((p) => {
    const message = problemWith(p, params[p.key]);
    return message ? [{ path: `params.${p.key}`, message }] : [];
  });
  const [first] = details;
  if (first) throw fieldError(first.path, first.message);
  return params;
}

/** Offices a report covers: the picked office (or area / zone / head office) and everything below it, inside the user's own area. */
async function officesFor(ctx: Ctx, params: Record<string, string>): Promise<{ ids: number[]; picked: number }> {
  const key = OFFICE_PARAMS.find((k) => params[k]);
  const picked = key ? Number(params[key]) : ctx.officeId;
  const inside = (await officeScope(picked)).filter((id) => ctx.officeIds.includes(id));
  if (!inside.length) throw forbidden('That office is outside your working area');
  if (params.exceptHeadOffice !== 'true' && params.exceptProjectOffice !== 'true') return { ids: inside, picked };
  const rows = await db.select({ id: offices.id, isHeadOffice: offices.isHeadOffice, isProjectOffice: offices.isProjectOffice }).from(offices).where(inArray(offices.id, inside));
  const kept = rows.filter((o) => !(params.exceptHeadOffice === 'true' && o.isHeadOffice) && !(params.exceptProjectOffice === 'true' && o.isProjectOffice)).map((o) => o.id);
  return { ids: kept.length ? kept : inside, picked };
}

const periodLine = (params: Record<string, string>): string[] => {
  if (params.dateFrom && params.dateTo) return [`Date: ${params.dateFrom} to ${params.dateTo}`];
  const single = params.date ?? params.dateTo;
  return single ? [`Date: ${single}`] : [];
};

const runSchema = z.object({ params: z.record(z.string(), z.unknown()).default({}), format: z.enum(['json', 'pdf', 'xlsx']).default('json'), variant: z.string().optional() });

reportsRouter.post('/:slug/run', async (req, res) => {
  const ctx = ctxOf(req);
  const report = catalogReports.find((r) => r.slug === req.params.slug);
  if (!report) throw notFound('Report');
  if (!mayOpen(ctx, report.slug)) throw forbidden();
  const builder = builderOf(report);
  if (!builder) throw notImplemented('This report is not available yet');
  const body = runSchema.parse(req.body ?? {});
  const params = readParams(report, body.params);
  const scopeOffices = await officesFor(ctx, params);
  const day = (await openDay(db, ctx.officeId)) ?? (await lastClosedDay(ctx.officeId));
  const scope: ReportScope = { ctx, officeIds: scopeOffices.ids, params, businessDate: day?.businessDate ?? today() };
  const result = await builder(scope);
  const [org] = await db.select({ name: organizations.name, address: organizations.address }).from(organizations).where(eq(organizations.id, ctx.orgId));
  const [office] = await db.select({ code: offices.code, name: offices.name }).from(offices).where(and(eq(offices.id, scopeOffices.picked), eq(offices.orgId, ctx.orgId)));
  const data = {
    slug: report.slug,
    title: report.name,
    header: {
      organization: org?.name ?? '', address: org?.address ?? null, office: office ? `${office.code} - ${office.name}` : '',
      lines: [...periodLine(params), ...(result.lines ?? [])], printDate: today(),
    },
    columns: result.columns,
    groups: result.groups,
    totals: result.totals ?? {},
    totalLabel: result.totalLabel ?? null,
    signatures: result.signatures ?? DEFAULT_SIGNATURES,
  };
  if (body.format === 'json') {
    res.json({ data });
    return;
  }
  await sendReportFile(res, data, body.format);
});
