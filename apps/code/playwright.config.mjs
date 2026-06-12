import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:14005';
const isProd = !BASE_URL.startsWith('http://localhost') || BASE_URL.endsWith(':3005');

export default defineConfig({
  testDir: './e2e',
  timeout: 15_000,
  use: {
    baseURL: BASE_URL,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  ...(isProd ? {} : {
    webServer: {
      command: 'node server/main.mjs',
      url: 'http://localhost:14005/api/me',
      reuseExistingServer: false,
      env: {
        PORT: '14005',
        APP_URL: 'http://localhost:14005',
        JWT_SECRET: 'test-secret-playwright',
        USAGE_LOG: '/tmp/code-e2e-usage.ndjson',
        ACCESS_LOG: '/tmp/code-e2e-access.log',
      },
    },
  }),
});
