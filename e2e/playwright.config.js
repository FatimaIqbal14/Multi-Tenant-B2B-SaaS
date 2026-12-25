import { defineConfig } from '@playwright/test';

// Runs against an app that is ALREADY running (dev servers, or `docker compose up`):
//   E2E_BASE_URL=http://localhost:8080 npm test
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,                                   // the tests share the seeded organizations
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173', trace: 'retain-on-failure' },
});
