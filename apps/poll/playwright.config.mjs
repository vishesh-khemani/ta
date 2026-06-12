import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:14004';
const isRemote = !BASE_URL.startsWith('http://localhost');

export default defineConfig({
  testDir: './e2e',
  timeout: isRemote ? 30_000 : 15_000,
  use: {
    baseURL: BASE_URL,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  ...(isRemote ? {} : {
    webServer: {
      command: 'node server/main.mjs',
      url: 'http://localhost:14004/api/config',
      reuseExistingServer: false,
      env: {
        PORT: '14004',
        APP_URL: 'http://localhost:14004',
        JWT_SECRET: 'test-secret-playwright',
        ADMIN_USERNAMES: 'test-admin',
        ENGAGEMENT_LOG: '/tmp/poll-e2e-engagement.ndjson',
        ACCESS_LOG: '/tmp/poll-e2e-access.log',
      },
    },
  }),
});
