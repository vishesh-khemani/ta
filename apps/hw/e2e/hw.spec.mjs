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
  return { name: 'hw_token', value: makeJWT(user), domain: cookieDomain, path: '/' };
}

const ADMIN = {
  github_username: process.env.TEST_ADMIN_USERNAME || 'vishesh-khemani',
  github_name: process.env.TEST_ADMIN_NAME || 'Vishesh Khemani',
  github_avatar_url: '',
};

const STUDENT = { github_username: 'test-student', github_name: 'Test Student', github_avatar_url: '' };

// --- home page ---

test('home page redirects admin to /admin/courses/', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/');
  await expect(page).toHaveURL(/\/admin\/courses\//);
});

test('home page shows course selector for student', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/');
  await expect(page.locator('#user-badge')).toContainText(STUDENT.github_username);
  await expect(page.locator('#content')).toBeVisible();
});

// --- admin courses page ---

test('admin courses page shows courses list', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/admin/courses/');
  await expect(page.locator('#username-badge')).toBeVisible();
  await expect(page.locator('#new-course-btn')).toBeVisible();
  await expect(page.locator('#courses-list')).toBeVisible();
});

test('admin courses page redirects non-admin to home', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/admin/courses/');
  await expect(page).toHaveURL(/^http:\/\/[^/]+\/$/);
});
