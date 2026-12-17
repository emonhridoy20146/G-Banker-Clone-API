import { and, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import multer from 'multer';
import { db, type DbOrTx } from '../db/client.js';
import { files } from '../db/schema/index.js';
import { ctxOf, type Ctx } from '../lib/context.js';
import { fieldError, notFound } from '../lib/errors.js';
import { newStorageKey, storage } from '../storage/index.js';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);
const LIMITS: Record<string, { bytes: number; types: Set<string> }> = {
  member_photo: { bytes: 100 * 1024, types: IMAGE_TYPES },
  member_thumb: { bytes: 100 * 1024, types: IMAGE_TYPES },
  signature: { bytes: 100 * 1024, types: IMAGE_TYPES },
  logo: { bytes: 500 * 1024, types: IMAGE_TYPES },
  document: { bytes: 5 * 1024 * 1024, types: new Set([...IMAGE_TYPES, 'application/pdf']) },
};

/** Multipart parser: one file in field `file`, kept in memory (files are small). */
export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('file');

/** Detects the real type from the first bytes; the client-supplied MIME type is not trusted. */
function sniff(buf: Buffer): string | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 4 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

export async function saveFile(ctx: Ctx, file: Express.Multer.File | undefined, kind: string, owner?: { table: string; id: number }, tx: DbOrTx = db) {
  if (!file) throw fieldError('file', 'File is required');
  const limit = LIMITS[kind] ?? (LIMITS.document as { bytes: number; types: Set<string> });
  const mimeType = sniff(file.buffer);
  if (!mimeType || !limit.types.has(mimeType)) throw fieldError('file', 'Only JPG or PNG images are allowed');
  if (file.size > limit.bytes) throw fieldError('file', `Max Size ${Math.round(limit.bytes / 1024)} kb`);
  const key = newStorageKey(ctx.orgId, kind, mimeType);
  await storage().put(key, file.buffer, mimeType);
  const [row] = await tx
    .insert(files)
    .values({ orgId: ctx.orgId, storageKey: key, originalName: file.originalname.slice(0, 200), mimeType, sizeBytes: file.size, kind, ownerTable: owner?.table, ownerId: owner?.id, createdBy: ctx.userId })
    .returning();
  const saved = row as typeof files.$inferSelect;
  return { id: saved.id, url: await storage().url(key), mimeType, sizeBytes: saved.sizeBytes };
}

/** file id -> browser URL, for presenting rows that reference files. */
export async function fileUrls(ids: Array<number | null | undefined>): Promise<Map<number, string>> {
  const wanted = [...new Set(ids.filter((v): v is number => typeof v === 'number'))];
  const out = new Map<number, string>();
  if (!wanted.length) return out;
  const rows = await db.select({ id: files.id, storageKey: files.storageKey }).from(files).where(inArray(files.id, wanted));
  await Promise.all(rows.map(async (r) => void out.set(r.id, await storage().url(r.storageKey))));
  return out;
}

export const filesRouter = Router();
filesRouter.post('/', upload, async (req, res) => {
  const kind = typeof req.body?.kind === 'string' && LIMITS[req.body.kind] ? req.body.kind : 'document';
  res.status(201).json({ data: await saveFile(ctxOf(req), req.file, kind) });
});
filesRouter.get('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  const [row] = await db.select().from(files).where(and(eq(files.id, Number(req.params.id) || 0), eq(files.orgId, ctx.orgId)));
  if (!row) throw notFound('File');
  res.redirect(await storage().url(row.storageKey));
});
