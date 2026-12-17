/** Environment of a test run: a throw-away database and fixed secrets, never the development or production ones. */
export const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://mfb:mfb@localhost:5432/mfb_test',
  DATABASE_SSL: 'false',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789',
  SECRETS_KEY: 'test-secrets-key-0123456789abcdef',
  STORAGE_DRIVER: 'local',
  STORAGE_LOCAL_DIR: './uploads-test',
  SEED_ADMIN_USERNAME: 'admin',
  SEED_ADMIN_PASSWORD: 'Test@12345',
  SEED_ORG_NAME: 'Test Organisation',
};
