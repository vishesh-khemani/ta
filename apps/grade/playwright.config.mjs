import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:14007';
const isProd = !BASE_URL.startsWith('http://localhost') || BASE_URL.endsWith(':3007');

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
      url: 'http://localhost:14007/',
      reuseExistingServer: false,
      env: {
        PORT: '14007',
        APP_URL: 'http://localhost:14007',
        JWT_SECRET: 'test-secret-playwright',
        ACCESS_LOG: '/tmp/grade-e2e-access.log',
      },
    },
  }),
});
