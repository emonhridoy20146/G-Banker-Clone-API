import { readFileSync } from 'node:fs';

export interface CatalogPage {
  key: string;
  name: string;
  menu: string;
  parentKey: string | null;
  depth: number;
  route: string | null;
  sortOrder: number;
  inSidebar: boolean;
  reportSlug?: string;
}
export interface ReportParam {
  key: string;
  label: string;
  type: string;
  source?: string;
  dependsOn?: string;
  options?: unknown[];
  required?: boolean;
  default?: unknown;
}
export interface CatalogReport {
  slug: string;
  name: string;
  groups: Array<{ group: string; label: string; sortOrder: number }>;
  params: ReportParam[];
  buttons: string[];
  inMenu: boolean;
  aliasOf?: string;
}

const load = <T>(file: string): T => JSON.parse(readFileSync(new URL(`../catalog/${file}`, import.meta.url), 'utf8')) as T;

export const catalogPages = load<CatalogPage[]>('pages.json');
export const catalogReports = load<CatalogReport[]>('reports.json');
