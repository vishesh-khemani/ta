import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:14006';
const isProd = !BASE_URL.startsWith('http://localhost') || BASE_URL.endsWith(':3006');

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
      url: 'http://localhost:14006/api/me',
      reuseExistingServer: false,
      env: {
        PORT: '14006',
        APP_URL: 'http://localhost:14006',
        JWT_SECRET: 'test-secret-playwright',
        COURSES_DB: '/tmp/hw-e2e-courses.db',
        ACCESS_LOG: '/tmp/hw-e2e-access.log',
      },
    },
  }),
});
