import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { unauthenticated } from './errors.js';

export interface AccessClaims {
  sub: number;
  org: number;
  role: number;
  /** Current office; null while the user still has to choose one. */
  office: number | null;
  name: string;
}

const BCRYPT_ROUNDS = 10;
const REFRESH_TOKEN_BYTES = 48;
const GCM_IV_BYTES = 12;
export const hashPassword = (plain: string): Promise<string> => bcrypt.hash(plain, BCRYPT_ROUNDS);
export const verifyPassword = (plain: string, hash: string): Promise<boolean> => bcrypt.compare(plain, hash);

export const signAccessToken = (claims: AccessClaims): string =>
  jwt.sign(claims, env.JWT_ACCESS_SECRET, { expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'], algorithm: 'HS256' });

export const verifyAccessToken = (token: string): AccessClaims => {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as unknown as AccessClaims;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) throw unauthenticated('Session expired', 'TOKEN_EXPIRED');
    throw unauthenticated('Invalid token');
  }
};

export const accessTtlSeconds = (): number => {
  const decoded = jwt.decode(signAccessToken({ sub: 0, org: 0, role: 0, office: null, name: '' })) as { exp: number; iat: number };
  return decoded.exp - decoded.iat;
};

/** Opaque refresh token: the raw value goes to the client, only its hash is stored. */
export const newRefreshToken = (): { raw: string; hash: string } => {
  const raw = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
  return { raw, hash: hashToken(raw) };
};
export const hashToken = (raw: string): string => createHash('sha256').update(raw).digest('hex');

const secretsKey = (): Buffer => createHash('sha256').update(env.SECRETS_KEY).digest();

/** AES-256-GCM for third-party secrets kept in the database (for example the SMS provider token). */
export const encryptSecret = (plain: string): string => {
  const iv = randomBytes(GCM_IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', secretsKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
};
export const decryptSecret = (stored: string): string => {
  const [iv, tag, enc] = stored.split('.').map((p) => Buffer.from(p, 'base64url'));
  if (!iv || !tag || !enc) throw new Error('Malformed secret');
  const decipher = createDecipheriv('aes-256-gcm', secretsKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
};
