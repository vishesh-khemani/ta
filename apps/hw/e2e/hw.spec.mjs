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

test('home page tells student to accept a pending GitHub invitation', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.route('**/api/courses', route => route.fulfill({
    json: { courses: [{ id: 1, github_org: 'my-org', name: 'CS 101' }] },
  }));
  await page.route('**/api/courses/1/assignments', route => route.fulfill({
    json: {
      assignments: [
        {
          id: 2, template_repo: 'hw1-template', status: 'PUBLISHED', accepted: true,
          repo_url: 'https://github.com/my-org/hw1-test-student', pr_url: 'https://github.com/my-org/hw1-test-student/pull/1',
          invite: { url: 'https://github.com/my-org/hw1-test-student/invitations', expired: false },
        },
        {
          id: 3, template_repo: 'hw2-template', status: 'PUBLISHED', accepted: true,
          repo_url: 'https://github.com/my-org/hw2-test-student', pr_url: 'https://github.com/my-org/hw2-test-student/pull/1',
          invite: { url: 'https://github.com/my-org/hw2-test-student/invitations', expired: true },
        },
      ],
    },
  }));
  await page.goto('/');
  await page.locator('#course-select').selectOption('1');

  const pending = page.locator('.assignment-item[data-assignment-id="2"] .invite-notice');
  await expect(pending.getByRole('link', { name: 'accept the GitHub invitation' }))
    .toHaveAttribute('href', 'https://github.com/my-org/hw1-test-student/invitations');
  await expect(page.locator('.assignment-item[data-assignment-id="3"] .invite-expired')).toContainText('expired');
});

// --- admin courses page ---

test('admin courses page shows courses list', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/admin/courses/');
  await expect(page.locator('#user-badge')).toBeVisible();
  await expect(page.locator('#new-course-btn')).toBeVisible();
  await expect(page.locator('#courses-list')).toBeVisible();
});

test('admin courses page redirects non-admin to home', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/admin/courses/');
  await expect(page).toHaveURL(/^http:\/\/[^/]+\/$/);
});

// --- admin assignment page: repo access ---

test('admin assignment page shows repo access and resends invites', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  const person = (github_user) => ({ id: github_user, role: 'StudentEnrollment', github_user, repo_url: `https://github.com/my-org/hw1-${github_user}`, pr_url: null });
  await page.route('**/api/assignments/5', route => route.fulfill({
    json: {
      assignment: { id: 5, course_id: 1, template_repo: 'hw1-template', status: 'PUBLISHED', created_at: '2026-10-01' },
      course: { id: 1, github_org: 'my-org' },
      people: ['ok', 'waiting', 'lapsed', 'gone'].map(person),
    },
  }));
  let resent = false;
  await page.route('**/api/assignments/5/repo-info*', route => route.fulfill({
    json: {
      repoInfo: [
        { github_user: 'ok', commit_count: 3, access: 'write', invite: null },
        { github_user: 'waiting', commit_count: 0, access: 'none', invite: 'pending' },
        { github_user: 'lapsed', commit_count: 0, access: 'none', invite: resent ? 'pending' : 'expired' },
        { github_user: 'gone', commit_count: 0, access: 'none', invite: resent ? 'pending' : null },
      ],
    },
  }));
  await page.route('**/api/assignments/5/resend-invites', route => {
    resent = true;
    return route.fulfill({ json: { resent: [{ github_user: 'lapsed' }, { github_user: 'gone' }], failed: [] } });
  });

  await page.goto('/admin/courses/course/assignments/assignment/?id=5');
  const row = (user) => page.locator('#people-tbody tr', { hasText: user });
  await expect(row('ok')).toContainText('Write');
  await expect(row('waiting')).toContainText('Invite pending');
  await expect(row('lapsed')).toContainText('Invite expired');
  await expect(row('gone')).toContainText('No access');
  await expect(row('ok').getByRole('link', { name: 'Workspace' })).toHaveAttribute('href', '/workspace/?assignment=5&user=ok');

  page.once('dialog', d => d.accept());
  await page.locator('#resend-invites-btn').click();
  await expect(page.locator('.resend-invites-result')).toContainText('Resent 2 invite(s): lapsed, gone.');
  await expect(row('lapsed')).toContainText('Invite pending');
  await expect(row('gone')).toContainText('Invite pending');
});
