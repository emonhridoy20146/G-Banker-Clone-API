import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomBytes } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';

export interface Storage {
  put(key: string, body: Buffer, mimeType: string): Promise<void>;
  /** URL a browser can load directly (public or signed). */
  url(key: string): Promise<string>;
  remove(key: string): Promise<void>;
}

const SIGNED_URL_SECONDS = 3600;
const KEY_RANDOM_BYTES = 16;
/**
 * One trailing slash at the end of a base URL, removed before a path is added.
 * Example: "https://cdn.example.com/" becomes "https://cdn.example.com"; "https://cdn.example.com" is unchanged.
 * https://regex101.com/?regex=%5C%2F%24&testString=https%3A%2F%2Fcdn.example.com%2F
 */
const TRAILING_SLASH = /\/$/;

class LocalStorage implements Storage {
  constructor(private dir: string) {}
  async put(key: string, body: Buffer): Promise<void> {
    const file = path.join(this.dir, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  }
  async url(key: string): Promise<string> {
    return `${env.PUBLIC_URL.replace(TRAILING_SLASH, '')}/uploads/${key}`;
  }
  async remove(key: string): Promise<void> {
    await unlink(path.join(this.dir, key)).catch(() => undefined);
  }
}

class S3Storage implements Storage {
  private client: S3Client;
  private bucket: string;
  constructor() {
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new Error('STORAGE_DRIVER=s3 needs S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY');
    }
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT || undefined,
      forcePathStyle: !!env.S3_ENDPOINT,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    });
  }
  async put(key: string, body: Buffer, mimeType: string): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: mimeType }));
  }
  async url(key: string): Promise<string> {
    if (env.S3_PUBLIC_URL) return `${env.S3_PUBLIC_URL.replace(TRAILING_SLASH, '')}/${key}`;
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: SIGNED_URL_SECONDS });
  }
  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

let instance: Storage | undefined;
export const storage = (): Storage => (instance ??= env.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage(path.resolve(env.STORAGE_LOCAL_DIR)));

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/** Unguessable object key: `<org>/<kind>/<yyyy>/<random>.<ext>`. */
export const newStorageKey = (orgId: number, kind: string, mimeType: string): string =>
  `${orgId}/${kind}/${new Date().getUTCFullYear()}/${randomBytes(KEY_RANDOM_BYTES).toString('hex')}.${EXT[mimeType] ?? 'bin'}`;
