import { defineConfig } from 'vitest/config';
import { TEST_ENV } from './tests/env.js';

const TEST_TIMEOUT_MS = 30_000;
const SETUP_TIMEOUT_MS = 120_000;

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    env: TEST_ENV,
    fileParallelism: false,
    testTimeout: TEST_TIMEOUT_MS,
    hookTimeout: SETUP_TIMEOUT_MS,
  },
});
