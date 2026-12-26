import type { Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { env } from './config/env.js';
import { db } from './db/client.js';

/**
 * The API's home page: what this service is, whether it and its database are up, and where to go next.
 * Browsers get a small HTML page; other clients get the same facts as JSON. No secrets or settings are shown.
 */

const VERSION = process.env.npm_package_version ?? '0.1.0';
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;

const LINKS = [
  { href: '/api/v1/health', label: 'Health check', note: 'Is the process up' },
  { href: '/api/v1/health/ready', label: 'Readiness', note: 'Is the database reachable' },
  { href: '/api/v1/openapi.json', label: 'OpenAPI document', note: 'Every endpoint, method and request body' },
] as const;

const uptimeText = (seconds: number): string => {
  const days = Math.floor(seconds / SECONDS_PER_DAY);
  const hours = Math.floor((seconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  const minutes = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  return [days ? `${days}d` : '', hours ? `${hours}h` : '', `${minutes}m`].filter(Boolean).join(' ');
};

const databaseUp = async (): Promise<boolean> => {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
};

const escapeHtml = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const statusBadge = (ok: boolean): string => (ok ? '<span class="ok">Connected</span>' : '<span class="down">Not reachable</span>');

const page = (info: { name: string; version: string; environment: string; database: boolean; uptime: string; time: string }): string => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(info.name)} API</title>
<style>
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #f4f6f8; color: #1f2933; margin: 0; }
  main { max-width: 640px; margin: 48px auto; background: #fff; border-radius: 10px; box-shadow: 0 1px 4px rgba(0,0,0,.08); padding: 32px; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  .sub { color: #616e7c; margin: 0 0 24px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
  td { padding: 8px 0; border-bottom: 1px solid #e4e7eb; }
  td:first-child { color: #616e7c; width: 40%; }
  .ok { color: #1b7f3b; font-weight: 600; }
  .down { color: #c62828; font-weight: 600; }
  h2 { font-size: 16px; margin: 0 0 8px; }
  ul { padding-left: 18px; margin: 0 0 24px; }
  li { margin: 6px 0; }
  a { color: #1565c0; }
  .note { color: #616e7c; }
  footer { color: #9aa5b1; font-size: 13px; }
  code { background: #f0f2f4; padding: 1px 4px; border-radius: 4px; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(info.name)} API</h1>
  <p class="sub">Micro-finance backend: members, savings, loans, collections, accounts, reports.</p>
  <table>
    <tr><td>Status</td><td><span class="ok">Running</span></td></tr>
    <tr><td>Database</td><td>${statusBadge(info.database)}</td></tr>
    <tr><td>Version</td><td>${escapeHtml(info.version)}</td></tr>
    <tr><td>Environment</td><td>${escapeHtml(info.environment)}</td></tr>
    <tr><td>Uptime</td><td>${escapeHtml(info.uptime)}</td></tr>
    <tr><td>Server time</td><td>${escapeHtml(info.time)}</td></tr>
  </table>
  <h2>Links</h2>
  <ul>
    ${LINKS.map((l) => `<li><a href="${l.href}">${l.label}</a> <span class="note">— ${l.note}</span></li>`).join('\n    ')}
  </ul>
  <h2>Using the API</h2>
  <p>All endpoints live under <code>/api/v1</code>. Sign in with <code>POST /api/v1/auth/login</code>, then send <code>Authorization: Bearer &lt;accessToken&gt;</code> on every call.
  The web app is the normal way to use this service.</p>
  <footer>${escapeHtml(info.name)} · API ${escapeHtml(info.version)}</footer>
</main>
</body>
</html>`;

/** GET / and GET /api/v1: service information as HTML for browsers, JSON otherwise. */
export async function home(req: Request, res: Response): Promise<void> {
  const database = await databaseUp();
  const info = {
    name: env.APP_NAME,
    version: VERSION,
    environment: env.NODE_ENV,
    database,
    uptime: uptimeText(process.uptime()),
    time: new Date().toISOString(),
  };
  if (req.accepts(['json', 'html']) === 'html') {
    res.type('html').send(page(info));
    return;
  }
  res.json({
    data: {
      ...info,
      status: 'ok',
      database: database ? 'connected' : 'unreachable',
      apiBase: '/api/v1',
      links: Object.fromEntries(LINKS.map((l) => [l.label, l.href])),
    },
  });
}
