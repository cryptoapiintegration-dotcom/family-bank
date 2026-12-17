import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/ui',
  timeout: 180_000,
  expect: {
    timeout: 20_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:18080',
    headless: true,
    viewport: { width: 1440, height: 920 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
