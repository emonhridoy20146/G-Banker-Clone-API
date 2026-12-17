import { eq, or } from 'drizzle-orm';
import { db } from '../db/client.js';
import { offices, orgPages, pages, rolePermissions, roles } from '../db/schema/index.js';
import type { PermissionLevel } from './context.js';

type PageRow = typeof pages.$inferSelect;

let pageCache: { at: number; rows: PageRow[] } | null = null;
const permCache = new Map<string, { at: number; map: Map<string, PermissionLevel> }>();
const officeCache = new Map<number, { at: number; ids: number[] }>();
const TTL = 30_000;

export async function allPages(): Promise<PageRow[]> {
  if (!pageCache || Date.now() - pageCache.at > 5 * 60_000) {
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

/** Nearest ancestor (or the page itself) at depth 2: the unit of organisation-wise permission. */
const depth2Of = (page: PageRow, byKey: Map<string, PageRow>): PageRow | undefined => {
  let p: PageRow | undefined = page;
  while (p && p.depth > 2) p = p.parentKey ? byKey.get(p.parentKey) : undefined;
  return p && p.depth === 2 ? p : undefined;
};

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
  const byKey = new Map(all.map((p) => [p.key, p]));
  const byId = new Map(all.map((p) => [p.id, p]));
  const [role] = await db.select().from(roles).where(eq(roles.id, roleId));
  const map = new Map<string, PermissionLevel>();

  if (role?.isSuperAdmin) {
    for (const p of all) map.set(p.key, 'full');
  } else {
    const enabled = new Set(
      (await db.select({ pageId: orgPages.pageId }).from(orgPages).where(eq(orgPages.orgId, orgId))).map((r) => byId.get(r.pageId)?.key),
    );
    const granted = new Map(
      (await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, roleId))).map((r) => [
        byId.get(r.pageId)?.key,
        r.level as PermissionLevel,
      ]),
    );
    for (const p of all) {
      if (p.depth < 2) continue;
      const d2 = depth2Of(p, byKey);
      if (!d2 || !(enabled.has(d2.key) || enabled.has(p.key))) continue;
      const level = granted.get(p.key) ?? (p.depth > 2 ? granted.get(d2.key) : undefined);
      if (!level) continue;
      map.set(p.key, level);
      // make ancestors visible
      let parent = p.parentKey ? byKey.get(p.parentKey) : undefined;
      while (parent) {
        if (!map.has(parent.key)) map.set(parent.key, 'readonly');
        parent = parent.parentKey ? byKey.get(parent.parentKey) : undefined;
      }
    }
    map.set('home', 'readonly');
  }
  permCache.set(cacheKey, { at: Date.now(), map });
  return map;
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
