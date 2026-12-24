import request from 'supertest';
import { createApp } from '../src/app.js';
import { TEST_ENV } from './env.js';

export const OK = 200;
export const CREATED = 201;
export const BAD_REQUEST = 400;
export const UNAUTHENTICATED = 401;
export const FORBIDDEN = 403;
export const CONFLICT = 409;
export const BUSINESS_RULE = 422;

/** A request body. */
export type Json = Record<string, unknown>;

/**
 * A response body read without a schema: any path can be followed (`reply.body.data.loan.id`) and the leaf is
 * compared with `expect`, or converted with `Number()` / `String()` when it is used as a value.
 */
export interface Loose {
  readonly [key: string]: Loose;
}

export interface Reply {
  status: number;
  body: Loose;
}

/** The `data` array of a list reply. */
export const rowsOf = (reply: Reply): Loose[] => reply.body.data as unknown as Loose[];

const app = createApp();
const API = '/api/v1';

/** A signed-in API client bound to one office. */
export interface Client {
  get(path: string): Promise<Reply>;
  post(path: string, body?: Json): Promise<Reply>;
  put(path: string, body?: Json): Promise<Reply>;
  del(path: string): Promise<Reply>;
  /** Sends one file in the multipart field `file`. */
  upload(path: string, content: Buffer, fileName: string): Promise<Reply>;
}

export const anonymous = {
  get: async (path: string): Promise<Reply> => request(app).get(API + path),
  post: async (path: string, body: Json = {}): Promise<Reply> => request(app).post(API + path).send(body),
};

export async function signIn(username: string, password: string, officeId?: number, orgCode?: string): Promise<Client> {
  const login = await anonymous.post('/auth/login', { username, password, officeId, orgCode });
  if (login.status !== OK) throw new Error(`Login failed for ${username}: ${JSON.stringify(login.body)}`);
  const bearer = { Authorization: `Bearer ${String(login.body.data?.accessToken)}` };
  return {
    get: async (path) => request(app).get(API + path).set(bearer),
    post: async (path, body = {}) => request(app).post(API + path).set(bearer).send(body),
    put: async (path, body = {}) => request(app).put(API + path).set(bearer).send(body),
    del: async (path) => request(app).delete(API + path).set(bearer),
    upload: async (path, content, fileName) => request(app).put(API + path).set(bearer).attach('file', content, fileName),
  };
}

/** The branch office created by the demo seed and a session of the seeded administrator in it. */
export async function adminAtBranch(): Promise<{ api: Client; officeId: number }> {
  const login = await anonymous.post('/auth/login', { username: TEST_ENV.SEED_ADMIN_USERNAME, password: TEST_ENV.SEED_ADMIN_PASSWORD });
  const branch = (login.body.data?.offices as unknown as Loose[]).find((o) => String(o.code) === '0001');
  if (!branch) throw new Error('The demo branch office is missing from the seed');
  const officeId = Number(branch.id);
  return { api: await signIn(TEST_ENV.SEED_ADMIN_USERNAME as string, TEST_ENV.SEED_ADMIN_PASSWORD as string, officeId), officeId };
}

export const ruleOf = (reply: Reply): string => String(reply.body.error?.details?.[0]?.rule);
export const codeOf = (reply: Reply): string => String(reply.body.error?.code);
