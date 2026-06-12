import { test, expect } from '@playwright/test';
import { createHmac } from 'node:crypto';

const JWT_SECRET = process.env.JWT_SECRET ?? 'test-secret-playwright';
const cookieDomain = new URL(process.env.BASE_URL ?? 'http://localhost').hostname;

function makeJWT(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  const sig = createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function makeCookie(user) {
  return { name: 'app_token', value: makeJWT(user), domain: cookieDomain, path: '/' };
}

const ADMIN = {
  github_username: process.env.TEST_ADMIN_USERNAME || 'vishesh-khemani',
  github_name: process.env.TEST_ADMIN_NAME || 'Vishesh Khemani',
  github_avatar_url: '',
};

const STUDENT = { github_username: 'test-student', github_name: 'Test Student', github_avatar_url: '' };

// --- runner page ---

test('runner page shows user login', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  await expect(page.locator('#user-login')).toBeVisible();
  await expect(page.locator('#user-login')).toContainText(STUDENT.github_username);
});

test('admin sees admin badge and usage link', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/runner/');
  await expect(page.locator('#admin-badge')).toBeVisible();
  await expect(page.locator('#usage-link')).toBeVisible();
});

test('non-admin does not see admin badge', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  await expect(page.locator('#user-info')).toBeVisible();
  await expect(page.locator('#admin-badge')).toBeHidden();
  await expect(page.locator('#usage-link')).toBeHidden();
});

test('URL params pre-fill language and code', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=print%28%27hello%27%29');
  await expect(page.locator('#language-select')).toHaveValue('python');
});

// --- usage page ---

test('usage page redirects non-admin to runner', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/usage/');
  await expect(page).toHaveURL(/\/runner\//);
});

test('usage page shows results for admin', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/usage/');
  await expect(page.locator('#results-panel')).toBeVisible();
});
