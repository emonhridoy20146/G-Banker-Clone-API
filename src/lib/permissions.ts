import { eq, or } from 'drizzle-orm';
import { db } from '../db/client.js';
import { offices, orgPages, pages, rolePermissions, roles } from '../db/schema/index.js';
import type { PermissionLevel } from './context.js';

type PageRow = typeof pages.$inferSelect;

let pageCache: { at: number; rows: PageRow[] } | null = null;
const permCache = new Map<string, { at: number; map: Map<string, PermissionLevel> }>();
const officeCache = new Map<number, { at: number; ids: number[] }>();
const TTL = 30_000;
const PAGE_CACHE_MS = 300_000;
/** Depth of the pages that organisation-wise permission switches on and off. */
const SCREEN_DEPTH = 2;

export async function allPages(): Promise<PageRow[]> {
  if (!pageCache || Date.now() - pageCache.at > PAGE_CACHE_MS) {
    pageCache = { at: Date.now(), rows: await db.select().from(pages).orderBy(pages.id) };
  }
  return pageCache.rows;
}

export function invalidatePermissions(): void {
  permCache.clear();
  pageCache = null;
}
export function invalidateOffices(): void {
  officeCache.clear();
}

/** Parent, grandparent, … of a page, nearest first. */
const ancestorsOf = (page: PageRow, byKey: Map<string, PageRow>): PageRow[] => {
  const parent = page.parentKey ? byKey.get(page.parentKey) : undefined;
  return parent ? [parent, ...ancestorsOf(parent, byKey)] : [];
};

/** Nearest ancestor (or the page itself) at depth 2: the unit of organisation-wise permission. */
const depth2Of = (page: PageRow, byKey: Map<string, PageRow>): PageRow | undefined => [page, ...ancestorsOf(page, byKey)].find((p) => p.depth === SCREEN_DEPTH);

/**
 * Effective permissions of a role: page key -> level. A page is granted when it is enabled for the
 * organisation and the role has a row for the page itself or for its depth-2 parent. Parent menus are added
 * (readonly) so that the sidebar tree can be built. Super admins get everything.
 */
export async function effectivePermissions(orgId: number, roleId: number): Promise<Map<string, PermissionLevel>> {
  const cacheKey = `${orgId}:${roleId}`;
  const hit = permCache.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL) return hit.map;

  const all = await allPages();
  const [role] = await db.select().from(roles).where(eq(roles.id, roleId));
  const map = role?.isSuperAdmin ? new Map(all.map((p): [string, PermissionLevel] => [p.key, 'full'])) : await roleGrants(orgId, roleId, all);
  permCache.set(cacheKey, { at: Date.now(), map });
  return map;
}

async function roleGrants(orgId: number, roleId: number, all: PageRow[]): Promise<Map<string, PermissionLevel>> {
  const byKey = new Map(all.map((p) => [p.key, p]));
  const byId = new Map(all.map((p) => [p.id, p]));
  const enabled = new Set(
    (await db.select({ pageId: orgPages.pageId }).from(orgPages).where(eq(orgPages.orgId, orgId))).map((r) => byId.get(r.pageId)?.key),
  );
  const granted = new Map(
    (await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, roleId))).map((r) => [
      byId.get(r.pageId)?.key,
      r.level as PermissionLevel,
    ]),
  );
  const levelOf = (p: PageRow): PermissionLevel | undefined => {
    const d2 = depth2Of(p, byKey);
    if (p.depth < SCREEN_DEPTH || !d2 || !(enabled.has(d2.key) || enabled.has(p.key))) return undefined;
    return granted.get(p.key) ?? (p.depth > SCREEN_DEPTH ? granted.get(d2.key) : undefined);
  };
  const grants = all.flatMap((p): [PageRow, PermissionLevel][] => {
    const level = levelOf(p);
    return level ? [[p, level]] : [];
  });
  // Parent menus of a granted page are visible (read only) so the sidebar tree can be built; own grants win.
  const parents = grants.flatMap(([p]) => ancestorsOf(p, byKey).map((a): [string, PermissionLevel] => [a.key, 'readonly']));
  return new Map<string, PermissionLevel>([...parents, ...grants.map(([p, level]): [string, PermissionLevel] => [p.key, level]), ['home', 'readonly']]);
}

/** The office itself plus every office below it in the hierarchy. */
export async function officeScope(officeId: number): Promise<number[]> {
  const hit = officeCache.get(officeId);
  if (hit && Date.now() - hit.at < TTL) return hit.ids;
  const rows = await db
    .select({ id: offices.id })
    .from(offices)
    .where(
      or(
        eq(offices.id, officeId),
        eq(offices.firstLevelId, officeId),
        eq(offices.secondLevelId, officeId),
        eq(offices.thirdLevelId, officeId),
        eq(offices.fourthLevelId, officeId),
      ),
    );
  const ids = rows.map((r) => r.id);
  officeCache.set(officeId, { at: Date.now(), ids });
  return ids;
}
