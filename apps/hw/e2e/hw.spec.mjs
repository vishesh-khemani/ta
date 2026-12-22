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

test('home page links a pending GitHub org invitation once for the course', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.route('**/api/courses', route => route.fulfill({
    json: { courses: [{ id: 1, github_org: 'my-org', name: 'CS 101' }] },
  }));
  await page.route('**/api/courses/1/assignments', route => route.fulfill({
    json: { assignments: [], orgInvite: { org: 'my-org', url: 'https://github.com/orgs/my-org/invitation' } },
  }));
  await page.goto('/');
  await page.locator('#course-select').selectOption('1');
  await expect(page.locator('.org-invite-notice').getByRole('link', { name: /my-org GitHub organization/ }))
    .toHaveAttribute('href', 'https://github.com/orgs/my-org/invitation');
});

test('admin course page warns when the org lets members read every repo', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.route('**/api/courses/1', route => route.fulfill({ json: { course: { id: 1, github_org: 'my-org', name: 'CS 101' } } }));
  await page.route('**/api/courses/1/people', route => route.fulfill({ json: { people: [] } }));
  await page.route('**/api/courses/1/org-policy', route => route.fulfill({ json: { orgPolicy: { baseRepoPermission: 'read', ok: false } } }));
  await page.goto('/admin/courses/course/?id=1');
  await expect(page.locator('.org-policy-warning')).toContainText("base repository permission is 'read'");
});

test('admin course page adds many people from a pasted list', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  let roster = [{ id: 1, github_user: 'alice', role: 'Student' }];
  const sent = [];
  await page.route('**/api/courses/1', route => route.fulfill({ json: { course: { id: 1, github_org: 'my-org', name: 'CS 101' } } }));
  await page.route('**/api/courses/1/people', route => route.fulfill({ json: { people: roster } }));
  await page.route('**/api/courses/1/org-policy', route => route.fulfill({ json: { orgPolicy: { baseRepoPermission: 'none', ok: true } } }));
  await page.route('**/api/courses/1/people/bulk', route => {
    const { people } = route.request().postDataJSON();
    sent.push(...people);
    const results = people.map(p => {
      const existing = roster.find(r => r.github_user === p.github_user);
      return { ...p, status: existing ? (existing.role === p.role ? 'unchanged' : 'updated') : 'added',
        orgMembership: p.role === 'Student' ? (p.github_user === 'bob' ? 'skipped' : 'pending') : 'skipped' };
    });
    roster = [...roster.filter(r => !people.some(p => p.github_user === r.github_user)), ...people.map((p, i) => ({ id: 10 + i, ...p }))];
    return route.fulfill({ json: { results } });
  });
  await page.goto('/admin/courses/course/?id=1');
  await page.getByText('Add many people').click();

  const box = page.getByLabel('GitHub usernames, one per line');
  await box.fill('GitHub username, role\nalice\n@bob\ncarol, TA\nbad_name');
  await expect(page.locator('#bulk-problems')).toContainText('Line 5: bad_name — not a valid GitHub username');
  await page.getByRole('button', { name: 'Add 3 people' }).click();

  expect(sent).toEqual([
    { github_user: 'alice', role: 'Student' },
    { github_user: 'bob', role: 'Student' },
    { github_user: 'carol', role: 'TA' },
  ]);
  await expect(page.locator('.bulk-summary')).toHaveText('Added: 2 · Already enrolled: 1');
  await expect(page.locator('.bulk-note')).toContainText("1 student wasn't invited to the GitHub org");
  await expect(page.locator('.bulk-results tbody tr')).toHaveCount(3);
  await expect(page.locator('.bulk-results tbody tr').nth(1)).toContainText('Not invited');
  await expect(page.locator('#people-container')).toContainText('carol');
  // Only what still needs fixing stays in the box.
  await expect(box).toHaveValue('bad_name');
  await expect(page.getByRole('button', { name: 'Add people' })).toBeDisabled();
});

// --- admin courses page ---

test('admin courses page shows courses list', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/admin/courses/');
  await expect(page.locator('#user-badge')).toBeVisible();
  await expect(page.locator('#new-course-btn')).toBeVisible();
  await expect(page.locator('#courses-list')).toBeVisible();
});

test('admin courses page sets a course\'s Canvas course and shows a bad one on the card', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  let course = { id: 1, github_org: 'my-org', name: 'CS 101', solution_github_user: null, collaborators: [], canvas_course_id: null, people_by_role: {}, created_at: '2026-12-16 10:00:00' };
  const patches = [];
  await page.route('**/api/courses', route => route.fulfill({ json: { courses: [course] } }));
  await page.route('**/api/courses/1', route => {
    const body = route.request().postDataJSON();
    patches.push(body);
    if (body.canvas_course_id === 'CSE 123') return route.fulfill({ status: 400, json: { error: 'canvas_course_id must be a link to the Canvas course or its id' } });
    course = { ...course, canvas_course_id: '4242' };
    return route.fulfill({ json: { course } });
  });
  await page.goto('/admin/courses/');
  const card = page.locator('.course-card[data-id="1"]');

  await card.locator('.edit-btn').click();
  await card.locator('.canvas-course-input').fill('CSE 123');
  await card.locator('.save-btn').click();
  await expect(card.locator('.card-error')).toHaveText(/must be a link to the Canvas course/);

  await card.locator('.canvas-course-input').fill('https://canvas.example.edu/courses/4242');
  await card.locator('.save-btn').click();
  await expect(card.locator('.settings-display')).toContainText('Canvas course: 4242');
  expect(patches.at(-1).canvas_course_id).toBe('https://canvas.example.edu/courses/4242');
});

test('admin grades page points to the course settings when there is no Canvas course', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await routeGradesCourse(page);
  await page.route('**/api/courses/1/grades', route => route.fulfill({
    json: { settings: { canvas_course_id: null, gpa_threshold_2: null, gpa_threshold_4: null }, canvasConfigured: true, canvasUrl: 'https://canvas.example.edu' },
  }));
  await page.goto('/admin/courses/course/grades/?id=1');
  await expect(page.locator('#grades-status a[href="/admin/courses/"]')).toBeVisible();
  await expect(page.locator('#grades-status')).toContainText('Edit → Canvas course');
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

// --- admin assignments page: points setup ---

test('admin assignments page sends you to grade when a previewed assignment has no points', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  let status = 'UNPUBLISHED';
  const assignment = () => ({ id: 4, course_id: 1, template_repo: 'hw1-template', repo_prefix: 'hw1', status, created_at: '2026-06-07 12:00:00' });
  await page.route('**/api/courses/1', route => route.fulfill({ json: { course: { id: 1, github_org: 'my-org', name: 'CS 101' } } }));
  await page.route('**/api/courses/1/assignments', route => route.fulfill({ json: { assignments: [assignment()] } }));
  await page.route('**/api/assignments/4', route => {
    status = route.request().postDataJSON().status;
    return route.fulfill({ json: { assignment: assignment(), pointsSetupUrl: 'https://grade.example/assignment/?courseId=1&id=4' } });
  });
  await page.goto('/admin/courses/course/assignments/?id=1');

  const notice = page.locator('#points-notice');
  await expect(notice).toBeHidden();
  await page.getByRole('button', { name: 'Preview →' }).click();
  await expect(notice).toContainText('hw1-template is in preview but has no points assigned');
  await expect(notice.getByRole('link', { name: 'assign points in grade' }))
    .toHaveAttribute('href', 'https://grade.example/assignment/?courseId=1&id=4');
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toBeHidden();
});

test('admin assignments page defaults the repo prefix from the template name', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.route('**/api/courses/1', route => route.fulfill({ json: { course: { id: 1, github_org: 'my-org', name: 'CS 101' } } }));
  await page.route('**/api/courses/1/assignments', route => route.fulfill({ json: { assignments: [] } }));
  await page.route('**/api/courses/1/repos', route => route.fulfill({ json: { repos: [{ name: 'hw1-template' }, { name: 'lab2-Template' }, { name: 'starter' }] } }));
  await page.goto('/admin/courses/course/assignments/?id=1');
  await page.locator('#new-assignment-btn').click();

  const template = page.getByLabel('Template repo');
  const prefix = page.getByLabel('Repo prefix');
  await expect(prefix).toHaveValue('hw1');
  await template.selectOption('lab2-Template');
  await expect(prefix).toHaveValue('lab2');
  await template.selectOption('starter');
  await expect(prefix).toHaveValue('');

  // A prefix the admin typed is kept when the template changes.
  await prefix.fill('cs101-hw1');
  await template.selectOption('hw1-template');
  await expect(prefix).toHaveValue('cs101-hw1');
});

for (const [from, button, action] of [
  ['PUBLISHED', 'Lock →', 'lock'],
  ['LOCKED', '← Publish', 'unlock'],
  ['LOCKED', 'Release Solution →', 'open-solution'],
  ['SOLUTION', '← Retract Solution', 'close-solution'],
]) {
  test(`admin assignments page: ${button} on a ${from} assignment opens the ${action} flow`, async ({ page, context }) => {
    await context.addCookies([makeCookie(ADMIN)]);
    await page.route('**/api/courses/1', route => route.fulfill({ json: { course: { id: 1, github_org: 'my-org', name: 'CS 101' } } }));
    await page.route('**/api/courses/1/assignments', route => route.fulfill({
      json: { assignments: [{ id: 4, course_id: 1, template_repo: 'hw1-template', status: from, created_at: '2026-06-07 12:00:00' }] },
    }));
    await page.route('**/api/assignments/4**', route => route.abort());
    await page.goto('/admin/courses/course/assignments/?id=1');
    await page.getByRole('button', { name: button }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/courses/course/assignments/assignment/\\?id=4&action=${action}$`));
  });
}

test('admin assignments page shows a failed transition without opening the create form', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.route('**/api/courses/1', route => route.fulfill({ json: { course: { id: 1, github_org: 'my-org', name: 'CS 101' } } }));
  await page.route('**/api/courses/1/assignments', route => route.fulfill({
    json: { assignments: [{ id: 4, course_id: 1, template_repo: 'hw1-template', status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' }] },
  }));
  await page.route('**/api/assignments/4', route => route.fulfill({ status: 422, json: { error: 'cannot transition from PREVIEW to PREVIEW' } }));
  await page.goto('/admin/courses/course/assignments/?id=1');
  await page.getByRole('button', { name: 'Preview →' }).click();
  await expect(page.getByRole('alert')).toHaveText('cannot transition from PREVIEW to PREVIEW');
  await expect(page.locator('#form-section')).toBeHidden();
});

// --- admin grades page ---

const GRADES = {
  settings: { canvas_course_id: '555', gpa_threshold_2: 70, gpa_threshold_4: 95 },
  canvasConfigured: true,
  canvasUrl: 'https://canvas.example.edu',
  canvasCourse: { id: '555', name: 'CS 101', weighted: true },
  groups: [{ id: '1', name: 'Homework', weight: 60 }, { id: '2', name: 'Exams', weight: 40 }],
  students: [
    { canvas_user_id: '100', name: 'Al Ash', sortable_name: 'Ash, Al', login_id: 'al@uni.edu', groups: { 1: 50, 2: null }, total: 50, github_user: null },
    { canvas_user_id: '101', name: 'Bo Zed', sortable_name: 'Zed, Bo', login_id: 'bo@uni.edu', groups: { 1: 90, 2: 80 }, total: 90, github_user: 'bozed' },
  ],
  github: { column: 'GitHub', missing: ['Al Ash'], invalid: [], duplicates: [] },
  fetchedAt: '2026-12-16T18:00:00.000Z',
};

async function routeGradesCourse(page) {
  await page.route('**/api/courses/1', route => route.fulfill({ json: { course: { id: 1, github_org: 'my-org', name: 'CS 101' } } }));
}

test('admin grades page shows group percentages and GPAs that follow the thresholds', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await routeGradesCourse(page);
  await page.route('**/api/courses/1/grades', route => route.fulfill({ json: GRADES }));
  let saved = null;
  await page.route('**/api/courses/1/grade-settings', route => {
    saved = route.request().postDataJSON();
    route.fulfill({ json: { settings: saved } });
  });
  await page.goto('/admin/courses/course/grades/?id=1');

  const bo = page.locator('#grades-table tbody tr', { hasText: 'Bo Zed' });
  await expect(page.locator('#grades-table thead')).toContainText('Homework60%');
  await expect(bo.locator('td').nth(1)).toHaveText('90.0%');
  await expect(bo.locator('td.total')).toHaveText('90.0%');
  await expect(bo.locator('td.gpa')).toHaveText('3.6');
  await expect(page.locator('#grades-table tbody tr', { hasText: 'Al Ash' }).locator('td').nth(2)).toHaveText('–');

  // GPAs update as the thresholds are typed, before saving.
  await page.fill('#gpa-4-input', '90');
  await expect(bo.locator('td.gpa')).toHaveText('4.0');
  await expect(page.locator('#settings-status')).toContainText('Save to keep them');
  await page.click('#settings-form button[type=submit]');
  await expect(page.locator('#settings-status')).toHaveText('Saved.');
  expect(saved).toEqual({ gpa_threshold_2: 70, gpa_threshold_4: 90 });
  await expect(page.locator('#settings-form input')).toHaveCount(2);
});

test('admin grades page shows class stats and a GPA distribution that follow the thresholds', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await routeGradesCourse(page);
  await page.route('**/api/courses/1/grades', route => route.fulfill({ json: GRADES }));
  await page.goto('/admin/courses/course/grades/?id=1');

  // Totals 50 and 90; with 2.0 at 70 and 4.0 at 95 the GPAs are 0.0 and 3.6.
  await expect(page.locator('#grades-tiles')).toContainText('Mean total70.0%');
  await expect(page.locator('#grades-tiles')).toContainText('Mean GPA1.80');
  await expect(page.locator('#grades-tiles')).toContainText('Below 2.01');
  const stat = (label) => page.locator('#grades-table tfoot tr', { hasText: label }).locator('td');
  await expect(stat('Mean').nth(3)).toHaveText('70.0%');      // Total column
  await expect(stat('Std dev').nth(3)).toHaveText('20.0 pts');
  await expect(stat('Graded').nth(2)).toHaveText('1');         // Exams: only Bo has a score

  const slots = page.locator('#gpa-chart .slot');
  await expect(slots).toHaveCount(9);
  await expect(page.locator('#gpa-chart .slot[aria-label="GPA 3.5–3.9: 1 student"]')).toHaveCount(1);
  await slots.nth(0).hover();
  await expect(page.locator('#gpa-chart .chart-tip')).toHaveText('GPA 0.0: 1 student');

  // Lowering the 4.0 threshold moves Bo to 4.0.
  await page.fill('#gpa-4-input', '90');
  await expect(page.locator('#gpa-chart .slot[aria-label="GPA 4.0: 1 student"]')).toHaveCount(1);
  await expect(page.locator('#grades-tiles')).toContainText('Mean GPA2.00');

  // No thresholds: no GPA chart.
  await page.fill('#gpa-4-input', '');
  await expect(page.locator('#gpa-chart .slot')).toHaveCount(0);
});

test('admin grades page sorts by a column and exports the table as CSV', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await routeGradesCourse(page);
  await page.route('**/api/courses/1/grades', route => route.fulfill({ json: GRADES }));
  await page.goto('/admin/courses/course/grades/?id=1');
  await page.click('th[data-col="total"]');
  await expect(page.locator('#grades-table tbody tr').first()).toContainText('Bo Zed');
  await expect(page.locator('#grades-table thead')).not.toContainText('GitHub');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#csv-btn')]);
  const csv = await (await download.createReadStream()).toArray();
  expect(Buffer.concat(csv).toString()).toBe([
    'Name,Canvas login,Homework (60%),Exams (40%),Total %,GPA',
    'Bo Zed,bo@uni.edu,90.00,80.00,90.00,3.6',
    'Al Ash,al@uni.edu,50.00,,50.00,0.0', // 0.4 is under 0.7
    '',
  ].join('\n'));
});

test('admin grades page explains when Canvas is not set up', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await routeGradesCourse(page);
  await page.route('**/api/courses/1/grades', route => route.fulfill({
    json: { settings: { canvas_course_id: null, gpa_threshold_2: null, gpa_threshold_4: null }, canvasConfigured: false, canvasUrl: null },
  }));
  await page.goto('/admin/courses/course/grades/?id=1');
  await expect(page.locator('#grades-status')).toContainText('CANVAS_TOKEN');
});

test('admin grades page shows who students can see grades and links to each student\'s view', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await routeGradesCourse(page);
  await page.route('**/api/courses/1/grades', route => route.fulfill({ json: GRADES }));
  await page.goto('/admin/courses/course/grades/?id=1');
  await expect(page.locator('#grades-status')).toContainText('No GitHub username for 1: Al Ash.');
  const view = page.locator('#grades-table tbody tr', { hasText: 'Bo Zed' }).getByRole('link', { name: 'view' });
  await expect(view).toHaveAttribute('href', '/grades/?course=1&user=bozed');
});

test('admin grades page creates the GitHub column in Canvas', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await routeGradesCourse(page);
  let created = false;
  await page.route('**/api/courses/1/grades*', route => route.fulfill({
    json: { ...GRADES, github: created ? { column: 'GitHub', missing: ['Al Ash', 'Bo Zed'], invalid: [], duplicates: [] } : { column: null, missing: [], invalid: [], duplicates: [] } },
  }));
  await page.route('**/api/courses/1/canvas-github-column', route => {
    created = true;
    route.fulfill({ status: 201, json: { column: { id: '8', title: 'GitHub' } } });
  });
  await page.goto('/admin/courses/course/grades/?id=1');
  await page.getByRole('button', { name: 'Create GitHub column in Canvas' }).click();
  await expect(page.locator('#grades-status')).toContainText('No GitHub username for 2');
});

test('admin grades page redirects non-admin to home', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/admin/courses/course/grades/?id=1');
  await expect(page).not.toHaveURL(/grades/);
});

// --- student grades page ---

const MY_GRADES = {
  course: { id: 1, name: 'CS 101', github_org: 'my-org' },
  available: true,
  canvasCourse: { name: 'CS 101 Fall', weighted: true },
  groups: [{ id: '1', name: 'Homework', weight: 60 }, { id: '2', name: 'Exams', weight: 40 }],
  me: { name: 'Test Student', groups: { 1: 90, 2: 70 }, total: 82, gpa: 3.0 },
  classStats: {
    groups: {
      1: { n: 6, hidden: false, mean: 73.3, median: 75, q1: 62.5, q3: 87.5 },
      2: { n: 4, hidden: true },
    },
    total: { n: 6, hidden: false, mean: 70, median: 71, q1: 60, q3: 80 },
    gpa: { n: 6, hidden: false, mean: 2.2, median: 2.1, q1: 1.2, q3: 2.9 },
  },
  percentile: 75,
  gpaDistribution: {
    bins: ['0.0', '0.7–0.9', '1.0–1.4', '1.5–1.9', '2.0–2.4', '2.5–2.9', '3.0–3.4', '3.5–3.9', '4.0']
      .map((label, i) => ({ label, count: [1, 0, 1, 0, 2, 0, 1, 1, 0][i] })),
    you: '3.0–3.4',
  },
  fetchedAt: '2026-12-16T18:00:00.000Z',
};

test('student grades page shows their grades beside class stats', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.route('**/api/courses/1/my-grades*', route => route.fulfill({ json: MY_GRADES }));
  await page.goto('/grades/?course=1');
  const tile = label => page.locator('.tile', { hasText: label }).locator('.tile-value');
  await expect(tile('Your total')).toHaveText('82.0%');
  await expect(tile('Your GPA')).toHaveText('3.0');
  await expect(tile('Your standing')).toHaveText('75th');
  const hw = page.locator('tbody tr', { hasText: 'Homework' });
  await expect(hw.locator('td.you')).toHaveText('90.0%');
  await expect(hw).toContainText('62.5% – 87.5%');
  await expect(page.locator('tbody tr', { hasText: 'Exams' })).toContainText('Too few graded to show');
  await expect(page.locator('#gpa-chart .slot.you .you-label')).toHaveText('You');
  await expect(page.locator('#gpa-chart .slot.you')).toHaveAttribute('aria-label', 'GPA 3.0–3.4: 1 student (including you)');
});

test('student grades page explains when grades are not available', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.route('**/api/courses/1/my-grades*', route => route.fulfill({
    json: { course: MY_GRADES.course, available: false, reason: 'not-listed', message: 'Your GitHub account (test-student) isn\'t listed for this course in Canvas. Ask your instructor to add it.' },
  }));
  await page.goto('/grades/?course=1');
  await expect(page.locator('#content')).toContainText('isn\'t listed for this course in Canvas');
  await expect(page.locator('.tiles')).toHaveCount(0);
});

test('student grades page ignores ?user= for students', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  let requested = null;
  await page.route('**/api/courses/1/my-grades*', route => { requested = route.request().url(); route.fulfill({ json: MY_GRADES }); });
  await page.goto('/grades/?course=1&user=someone-else');
  await expect(page.locator('.tiles')).toBeVisible();
  expect(requested).not.toContain('user=');
});

test('home page links to a course\'s grades when it has a Canvas course', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.route('**/api/courses', route => route.fulfill({ json: { courses: [{ id: 1, github_org: 'my-org', name: 'CS 101', canvas_course_id: '555' }] } }));
  await page.route('**/api/courses/1/assignments', route => route.fulfill({ json: { assignments: [] } }));
  await page.goto('/');
  await page.selectOption('#course-select', '1');
  await expect(page.getByRole('link', { name: 'Your grades' })).toHaveAttribute('href', '/grades/?course=1');
});

test('admin courses page archives a course into the collapsed Archived section', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  let courses = [
    { id: 1, github_org: 'org-live', name: 'CS 101', archived_at: null, created_at: '2026-09-01 12:00:00' },
    { id: 2, github_org: 'org-old', name: 'CS 100', archived_at: '2026-06-01 12:00:00', created_at: '2026-01-01 12:00:00' },
  ];
  const archivedIds = [];
  await page.route('**/api/courses', route => route.fulfill({ json: { courses } }));
  await page.route('**/api/courses/1/archive', route => {
    archivedIds.push(1);
    courses = [{ ...courses[0], archived_at: '2026-12-22 12:00:00' }, courses[1]];
    return route.fulfill({ json: { course: courses[0] } });
  });
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/admin/courses/');

  const archived = page.locator('.archived-section');
  await expect(archived.locator('summary')).toHaveText('Archived courses (1)');
  await expect(archived.locator('.course-card[data-id="2"] .unarchive-btn')).toBeHidden(); // collapsed
  await page.locator('.course-card[data-id="1"] .archive-btn').click();

  await expect(archived.locator('summary')).toHaveText('Archived courses (2)');
  expect(archivedIds).toEqual([1]);
  await expect(page.locator('#courses-list > .course-card')).toHaveCount(0);
  await archived.locator('summary').click();
  await expect(archived.locator('.course-card[data-id="1"] .unarchive-btn')).toBeVisible();
});
