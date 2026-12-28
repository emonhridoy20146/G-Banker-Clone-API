import 'dotenv/config';
import { z } from 'zod';

const DEFAULT_PORT = 4000;
const MIN_SECRET_LENGTH = 16;
const DEFAULT_REFRESH_DAYS = 7;
/** The organisation's own name, shown as the site name. */
export const SITE_NAME = 'Ashar Alo Sarvik Gram Unnoyon Somobay Somiti Limited';
/** The placeholder product name used before the organisation chose its own. */
export const LEGACY_APP_NAME = 'MicroFin Banker';
/**
 * A Postgres connection string that asks for TLS.
 * Example: "postgres://u:p@host/db?sslmode=require" matches; "postgres://u:p@localhost/db" does not.
 * https://regex101.com/?regex=sslmode%3Drequire&testString=postgres%3A%2F%2Fu%3Ap%40host%2Fdb%3Fsslmode%3Drequire
 */
const SSL_REQUIRED = /sslmode=require/;

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(DEFAULT_PORT),
  // An old .env may still carry the placeholder product name; the organisation's own name replaces it.
  APP_NAME: z.string().default(SITE_NAME).transform((name) => (name === LEGACY_APP_NAME ? SITE_NAME : name)),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: z.string().default('false'),
  JWT_ACCESS_SECRET: z.string().min(MIN_SECRET_LENGTH),
  JWT_REFRESH_SECRET: z.string().min(MIN_SECRET_LENGTH),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().default(DEFAULT_REFRESH_DAYS),
  SECRETS_KEY: z.string().min(MIN_SECRET_LENGTH),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./uploads'),
  PUBLIC_URL: z.string().default('http://localhost:4000'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_URL: z.string().optional(),
  SEED_ADMIN_USERNAME: z.string().default('admin'),
  SEED_ADMIN_PASSWORD: z.string().default(''),
  SEED_ORG_NAME: z.string().default(SITE_NAME),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${issues}\nCopy .env.example to .env and fill it in.`);
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  databaseSsl: parsed.data.DATABASE_SSL === 'true' || SSL_REQUIRED.test(parsed.data.DATABASE_URL),
};
