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

const STUDENT = { github_username: 'test-student', github_name: 'Test Student', github_avatar_url: '' };
const BASE = '**/api/assignments/2/workspace';

const TREE = [
  { name: 'src', path: 'src', type: 'dir', children: [
    { name: 'Q1.java', path: 'src/Q1.java', type: 'file' },
    { name: 'Q1Test.java', path: 'src/Q1Test.java', type: 'file' },
  ] },
];

function results(addsPassing) {
  return { packages: [{ name: 'hw', suites: [{
    name: 'Q1Test', fqn: 'hw.Q1Test', tests: 2, failures: addsPassing ? 0 : 1, errors: 0, skipped: 0,
    cases: [
      { name: 'compiles', status: 'passed', time: 0.01 },
      addsPassing
        ? { name: 'adds', status: 'passed', time: 0.01 }
        : { name: 'adds', status: 'failed', message: 'expected: <3> but was: <0>' },
    ],
  }] }], run_error: null };
}

// In-memory stand-in for the workspace API, so the page is exercised end to
// end without git, Docker or GitHub.
async function mockWorkspace(page, { cloned = true, locked = false, solution = false } = {}) {
  const state = {
    cloned,
    files: { 'src/Q1.java': 'class Q1 {}\n', 'src/Q1Test.java': 'class Q1Test {}\n' },
    committed: { 'src/Q1.java': 'class Q1 {}\n' },
    saves: [], commits: [],
  };
  const changes = () => (state.files['src/Q1.java'] !== state.committed['src/Q1.java'] ? [{ code: ' M', path: 'src/Q1.java' }] : []);

  await page.route(BASE, route => route.fulfill({ json: {
    repo: 'hw1-test-student', cloned: state.cloned, writable: !locked, locked, solutionAvailable: solution,
    editableFiles: ['src/Q1.java'], changes: changes(), behind: 0, headSha: 'abc1234',
  } }));
  await page.route(`${BASE}/clone`, route => { state.cloned = true; return route.fulfill({ json: { cloned: true } }); });
  await page.route(`${BASE}/tree`, route => route.fulfill({ json: { tree: TREE } }));
  await page.route(`${BASE}/file?*`, route => {
    const url = new URL(route.request().url());
    const path = url.searchParams.get('path');
    if (route.request().method() === 'PUT') {
      const { content } = route.request().postDataJSON();
      state.saves.push({ path, content });
      state.files[path] = content;
      return route.fulfill({ json: { saved: true } });
    }
    return route.fulfill({ json: { content: state.files[path], editable: !locked && path === 'src/Q1.java' } });
  });
  await page.route(`${BASE}/solution-file?*`, route => {
    const path = new URL(route.request().url()).searchParams.get('path');
    return route.fulfill({ json: path === 'src/Q1.java' ? { content: 'class Q1 { solved }\n' } : { missing: true } });
  });
  await page.route(`${BASE}/tests`, route => route.fulfill({ json: { latest: null, history: [] } }));
  await page.route(`${BASE}/tests/run`, route => {
    const passing = state.files['src/Q1.java'].includes('a + b');
    const first = !state.ran;
    state.ran = true;
    return route.fulfill({ json: {
      results: results(passing),
      delta: {
        passed: passing ? 2 : 1, total: 2, previousPassed: first ? null : 1,
        newlyPassing: passing && !first ? ['hw/Q1Test/adds'] : [],
        newlyFailing: [], stillFailing: passing ? [] : ['hw/Q1Test/adds'], newTests: [],
      },
    } });
  });
  await page.route(`${BASE}/commit`, route => {
    state.commits.push(route.request().postDataJSON().message);
    state.committed['src/Q1.java'] = state.files['src/Q1.java'];
    return route.fulfill({ json: { committed: true, sha: 'def5678abc' } });
  });
  return state;
}

test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: 'hw_token', value: makeJWT(STUDENT), domain: cookieDomain, path: '/' }]);
});

test('workspace clones on first visit', async ({ page }) => {
  await mockWorkspace(page, { cloned: false });
  await page.goto('/workspace/?assignment=2');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
});

test('non-graded files open read-only', async ({ page }) => {
  await mockWorkspace(page);
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(page.locator('#readonly-banner')).toBeHidden();

  await page.locator('.tree-file-name[data-path="src/Q1Test.java"]').click();
  await expect(page.locator('#readonly-banner')).toContainText("isn't graded");
  await expect(page.locator('#discard-btn')).toHaveCount(0);
});

test('edit, save, run tests with feedback, then commit', async ({ page }) => {
  const state = await mockWorkspace(page);
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');

  await page.getByRole('button', { name: 'Run tests' }).click();
  await expect(page.locator('.score-line')).toHaveText('1 / 2 passing');
  await expect(page.locator('.chip.still')).toHaveText('Q1Test.adds');
  await expect(page.locator('.tc-msg')).toHaveText('expected: <3> but was: <0>');

  await page.locator('.CodeMirror').click();
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('class Q1 { int add(int a, int b) { return a + b; } }\n'));
  await expect(page.locator('#dirty-dot')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('#dirty-dot')).toBeHidden();
  expect(state.saves).toEqual([{ path: 'src/Q1.java', content: 'class Q1 { int add(int a, int b) { return a + b; } }\n' }]);
  await expect(page.locator('#sync-status')).toHaveText('1 uncommitted file');
  await expect(page.locator('.tree-mark.modified')).toHaveCount(1);

  await page.getByRole('button', { name: 'Run tests' }).click();
  await expect(page.locator('.score-line')).toContainText('2 / 2 passing');
  await expect(page.locator('.score-change')).toHaveText('(+1)');
  await expect(page.locator('.chip.pass')).toHaveText('Q1Test.adds');

  await page.getByRole('button', { name: 'Commit & push' }).click();
  await expect(page.locator('#commit-files')).toHaveText('src/Q1.java');
  await page.locator('#commit-message').fill('Solve Q1');
  await page.locator('#commit-confirm').click();
  await expect(page.locator('#notice')).toContainText('Pushed def5678');
  expect(state.commits).toEqual(['Solve Q1']);
  await expect(page.locator('#sync-status')).toHaveText('Up to date with your last commit');
});

test('locked assignments are view and test only', async ({ page }) => {
  await mockWorkspace(page, { locked: true });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#sync-status')).toContainText('Locked');
  await expect(page.locator('#readonly-banner')).toContainText('locked');
  await expect(page.getByRole('button', { name: 'Commit & push' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Run tests' })).toBeEnabled();
});

test('home page links accepted assignments to their workspace', async ({ page }) => {
  await page.route('**/api/courses', route => route.fulfill({ json: { courses: [{ id: 1, github_org: 'my-org', name: 'CS 101' }] } }));
  await page.route('**/api/courses/1/assignments', route => route.fulfill({ json: { assignments: [{
    id: 2, template_repo: 'hw1-template', status: 'PUBLISHED', accepted: true,
    repo_url: 'https://github.com/my-org/hw1-test-student', pr_url: 'https://github.com/my-org/hw1-test-student/pull/1',
  }] } }));
  await page.goto('/');
  await page.locator('#course-select').selectOption('1');
  await expect(page.getByRole('link', { name: 'Open workspace' })).toHaveAttribute('href', '/workspace/?assignment=2');
});

test('solution assignments show the solution file next to the student\'s', async ({ page }) => {
  await mockWorkspace(page, { locked: true, solution: true });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  const pane = page.locator('#solution-pane');
  await expect(pane).toBeVisible();
  await expect(pane.locator('.CodeMirror')).toContainText('class Q1 { solved }');

  await page.locator('.tree-file-name[data-path="src/Q1Test.java"]').click();
  await expect(page.locator('#solution-note')).toHaveText('The solution has no file at this path.');

  await page.getByLabel('Show solution').uncheck();
  await expect(pane).toBeHidden();
  await page.reload();
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(pane).toBeHidden();
});

test('the solution pane is absent before the solution is opened', async ({ page }) => {
  await mockWorkspace(page, { locked: true });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(page.getByLabel('Show solution')).toHaveCount(0);
  await expect(page.locator('#solution-pane')).toBeHidden();
});
