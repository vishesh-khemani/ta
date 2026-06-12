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
  return { name: 'grade_token', value: makeJWT(user), domain: cookieDomain, path: '/' };
}

const ADMIN = {
  github_username: process.env.TEST_ADMIN_USERNAME || 'vishesh-khemani',
  github_name: process.env.TEST_ADMIN_NAME || 'Vishesh Khemani',
  github_avatar_url: '',
};

const STUDENT = { github_username: 'test-student', github_name: 'Test Student', github_avatar_url: '' };

test('home page shows admin badge for admin', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/');
  await expect(page.locator('#user-badge')).toContainText('admin');
});

test('home page shows access denied for non-admin', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/');
  await expect(page.locator('#content')).toContainText('Access denied.');
});
