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

// --- extra credit (grade API mocked; hw isn't running in these tests) ---

const EC_FILE_POINTS = [
  { file_path: 'q1.md', total_points: 10, extra_credit: false },
  { file_path: 'q2_extra.md', total_points: 5, extra_credit: true },
];
// q1 loses 2; q2 earns 7, which caps at its 5 points.
const EC_SCORES = [
  { repo: 'hw1-alice', file_path: 'q1.md', delta: -2 },
  { repo: 'hw1-alice', file_path: 'q2_extra.md', delta: 7 },
];

async function mockGradeApi(page, { onSetFilePoints } = {}) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = body => route.fulfill({ json: body });
    if (p === '/api/me') return json({ ...ADMIN, isAdmin: true, canGrade: true });
    if (p === '/api/courses/1') return json({ course: { id: 1, github_org: 'my-org', name: 'CS 101' } });
    if (p === '/api/courses/1/assignments') return json({ assignments: [{ id: 2, course_id: 1, repo_prefix: 'hw1', template_repo: 'hw1-template', status: 'LOCKED' }] });
    if (p === '/api/assignments/2') return json({ people: [{ github_user: 'alice', role: 'StudentEnrollment', accepted: true }] });
    if (p.endsWith('/repos/hw1-alice/tree')) {
      return json({ cloned_at: '2026-11-01T00:00:00Z', tree: EC_FILE_POINTS.map(fp => ({ type: 'file', name: fp.file_path, path: fp.file_path })) });
    }
    if (p.endsWith('/file-points') && route.request().method() === 'PUT') {
      onSetFilePoints?.(route.request().postDataJSON());
      return json({ ok: true });
    }
    if (p.endsWith('/file-points')) return json({ filePoints: EC_FILE_POINTS });
    if (p.endsWith('/scores')) return json({ scores: EC_SCORES, commentCounts: [] });
    if (p.endsWith('/clone')) return json({ repos: [{ repo: 'hw1-alice', cloned_at: '2026-11-01T00:00:00Z' }] });
    return route.fulfill({ status: 404, json: { error: 'not mocked' } });
  });
}

test('student page scores extra credit separately and toggles it from the file tree', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  const saved = [];
  await mockGradeApi(page, { onSetFilePoints: body => saved.push(body) });
  await page.goto('/student/?courseId=1&assignmentId=2&repo=hw1-alice');

  const summary = page.locator('#scores-summary');
  await expect(summary.locator('tr', { hasText: 'q1.md' })).toContainText('8 / 10');
  await expect(summary.locator('tr', { hasText: 'q2_extra.md' })).toContainText('EC');
  await expect(summary.locator('tr', { hasText: 'q2_extra.md' })).toContainText('5 / 5');
  await expect(summary.locator('tfoot')).toContainText('13 / 10');

  // Turning extra credit off makes q2 a regular 5-point question: 5 + 7 = 12, out of 15.
  const ecToggle = page.locator('.tree-ec-btn[data-path="q2_extra.md"]');
  await expect(ecToggle).toHaveClass(/tree-ec-on/);
  await ecToggle.click();
  await expect(page.locator('.tree-ec-btn[data-path="q2_extra.md"]')).not.toHaveClass(/tree-ec-on/);
  await expect(summary.locator('tfoot')).toContainText('20 / 15');
  expect(saved).toEqual([{ filePath: 'q2_extra.md', totalPoints: 5, extraCredit: false }]);
});

test('gradebook labels extra-credit columns and leaves them out of the max', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await mockGradeApi(page);
  await page.goto('/assignment/?courseId=1&id=2');
  await expect(page.locator('.student-table thead')).toContainText('q2_extra.md (5 EC)');
  const row = page.locator('tr.student-row[data-repo="hw1-alice"]');
  await expect(row.locator('td[data-ck="totalScore"]')).toHaveText('13 / 10');
});

test('file view marks the lines changed from the starter code', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.route('**/api/**', async route => {
    const p = new URL(route.request().url()).pathname;
    const json = body => route.fulfill({ json: body });
    if (p === '/api/me') return json({ ...ADMIN, isAdmin: true, canGrade: true });
    if (p === '/api/courses/1') return json({ course: { id: 1, github_org: 'my-org', name: 'CS 101' } });
    if (p === '/api/courses/1/assignments') return json({ assignments: [{ id: 2, course_id: 1, repo_prefix: 'hw1' }] });
    if (p.endsWith('/file-points')) return json({ filePoints: [] });
    if (p.endsWith('/repos/hw1-alice/file')) {
      return json({
        content: 'class Q1 {\n  int x;\n  int y;\n}\nclass Extra {}\n',
        starter: { content: 'class Q1 {\n  // TODO\n}\n' },
      });
    }
    if (p.endsWith('/comments')) return json({ comments: [], suggestions: [] });
    return route.fulfill({ status: 404, json: { error: 'not mocked' } });
  });
  await page.goto('/file/?courseId=1&assignmentId=2&path=Q1.java&repos=hw1-alice');

  const lines = page.locator('.file-line');
  await expect(lines).toHaveCount(5);
  await expect(lines.nth(0)).not.toHaveClass(/diff-/);
  await expect(lines.nth(1)).toHaveClass(/diff-modified/);
  await expect(lines.nth(1).locator('.diff-mark')).toHaveAttribute('title', 'Was:\n  // TODO');
  await expect(lines.nth(2)).toHaveClass(/diff-modified/);
  await expect(lines.nth(4)).toHaveClass(/diff-added/);
  await expect(page.locator('.student-section .diff-summary')).toHaveText('+3 −1');
});
