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
async function mockWorkspace(page, { cloned = true, locked = false, solution = false, feedback = { reviews: [], comments: [] }, mainClasses = null, timed = null } = {}) {
  const state = {
    cloned, timed, activity: [], started: 0, submitted: 0,
    files: { 'src/Q1.java': 'class Q1 {}\n', 'src/Q1Test.java': 'class Q1Test {}\n' },
    committed: { 'src/Q1.java': 'class Q1 {}\n' },
    saves: [], commits: [], programRuns: [],
    // Commit history, newest first, with each commit's files.
    history: [
      { sha: 'a'.repeat(40), subject: 'Template update', files: { 'src/Q1.java': 'class Q1 {}\n', 'src/Q1Test.java': 'class Q1Test {}\n' } },
      { sha: 'c'.repeat(40), subject: 'Initial commit', files: { 'src/Q1.java': 'class Q1 {}\n' } },
    ],
  };
  const changes = () => (state.files['src/Q1.java'] !== state.committed['src/Q1.java'] ? [{ code: ' M', path: 'src/Q1.java' }] : []);

  await page.route(BASE, route => route.fulfill({ json: {
    repo: 'hw1-test-student', repoUrl: 'https://github.com/my-org/hw1-test-student', cloned: state.cloned, writable: !locked, locked, solutionAvailable: solution,
    editableFiles: ['src/Q1.java'], changes: changes(), behind: 0, headSha: state.history[0].sha,
    // Fixed list if given, else follows whether the saved Q1.java has a main.
    mainClasses: mainClasses ?? (state.files['src/Q1.java'].includes('static void main') ? [{ path: 'src/Q1.java', className: 'Q1' }] : []),
    timed: state.timed,
  } }));
  await page.route(`${BASE}/activity`, route => { state.activity.push(route.request().postDataJSON()); return route.fulfill({ json: { recorded: true } }); });
  await page.route(`${BASE}/start`, route => {
    state.started++;
    state.timed = { ...state.timed, phase: 'in_progress', startedAt: new Date().toISOString(), remainingMs: state.timed.limitMinutes * 60 * 1000 };
    return route.fulfill({ json: { started: true, timed: state.timed } });
  });
  await page.route(`${BASE}/submit`, route => {
    state.submitted++;
    state.timed = { ...state.timed, phase: 'ended', remainingMs: null, submittedAt: new Date().toISOString(), submitSha: 'e'.repeat(40) };
    return route.fulfill({ json: { submitted: true, timed: state.timed } });
  });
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
  await page.route(`${BASE}/feedback`, route => route.fulfill({ json: { ...feedback, prUrl: 'https://github.com/my-org/hw1-test-student/pull/1' } }));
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
  await page.route(`${BASE}/run`, route => {
    const body = route.request().postDataJSON();
    state.programRuns.push(body);
    if (state.files['src/Q1.java'].includes('oops')) {
      return route.fulfill({ json: { stdout: '', stderr: '[ERROR] Q1.java:[1,12] cannot find symbol', exitCode: 1, compileFailed: true, className: 'Q1', timedOut: false } });
    }
    return route.fulfill({ json: { stdout: `got ${body.args.join('|')} / ${body.stdin}`, stderr: '', exitCode: 0, compileFailed: false, className: 'Q1', timedOut: false } });
  });
  await page.route(`${BASE}/commits`, route => route.fulfill({ json: {
    commits: state.history.map(({ sha, subject }) => ({ sha, subject, author: 'test-student', date: '2026-12-01T00:00:00Z' })),
  } }));
  await page.route(`${BASE}/base-file?*`, route => {
    const url = new URL(route.request().url());
    const content = state.history.find(c => c.sha === url.searchParams.get('base'))?.files[url.searchParams.get('path')];
    return route.fulfill({ json: content === undefined ? { missing: true } : { content } });
  });
  await page.route(`${BASE}/diff?*`, route => {
    const commit = state.history.find(c => c.sha === new URL(route.request().url()).searchParams.get('base'));
    return route.fulfill({ json: { files: Object.keys(state.files).filter(p => state.files[p] !== commit.files[p]) } });
  });
  await page.route(`${BASE}/commit`, route => {
    state.commits.push(route.request().postDataJSON().message);
    state.committed['src/Q1.java'] = state.files['src/Q1.java'];
    state.history.unshift({ sha: 'd'.repeat(40), subject: 'Solve Q1', files: { ...state.files } });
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

test('posted PR feedback shows in the panel and under the commented lines', async ({ page }) => {
  await mockWorkspace(page, { feedback: {
    reviews: [{ id: 1, user: 'ta', submittedAt: '2026-11-01T00:00:00Z', bodyHtml: '<p><em>Graded by ta</em></p><table><tr><th>File</th><th>Score</th></tr><tr><td>src/Q1.java</td><td>4 / 5</td></tr></table>' }],
    comments: [
      { id: 2, path: 'src/Q1.java', line: 1, outdated: false, user: 'ta', bodyHtml: '<p>Missing the add method (-1)</p><img src="x" onerror="window.__xss = 1">' },
      { id: 3, path: 'src/Q1Test.java', line: 1, outdated: true, user: 'ta', bodyHtml: '<p>Old note</p>' },
    ],
  } });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');

  const panel = page.locator('#grader-feedback');
  await expect(panel).toContainText('Grader feedback (2 comments)');
  await expect(panel.locator('.review table')).toContainText('4 / 5');
  await expect(panel.getByRole('link', { name: 'View PR' })).toHaveAttribute('href', 'https://github.com/my-org/hw1-test-student/pull/1');

  await expect(page.locator('.CodeMirror .inline-comment')).toHaveCount(1);
  await expect(page.locator('.CodeMirror .inline-comment')).toContainText('Missing the add method (-1)');
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();

  await panel.getByRole('button', { name: 'src/Q1Test.java:1' }).click();
  await expect(page.locator('#editor-path')).toHaveText('src/Q1Test.java');
  await expect(page.locator('.CodeMirror .inline-comment.outdated')).toContainText('Old note');
});

test('the feedback panel says when nothing has been posted', async ({ page }) => {
  await mockWorkspace(page);
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#grader-feedback')).toContainText('No feedback has been posted yet.');
});

test('an admin views a student\'s workspace read-only', async ({ page, context }) => {
  await context.addCookies([{ name: 'hw_token', value: makeJWT({ github_username: 'vishesh-khemani', github_name: 'Admin', github_avatar_url: '' }), domain: cookieDomain, path: '/' }]);
  const users = new Set();
  await page.route(url => url.pathname.startsWith('/api/assignments/2/workspace'), route => {
    const url = new URL(route.request().url());
    users.add(url.searchParams.get('user'));
    const action = url.pathname.replace('/api/assignments/2/workspace', '');
    const json = {
      '': { repo: 'hw1-alice', cloned: true, writable: false, locked: false, asAdmin: true, githubUser: 'alice',
        editableFiles: ['src/Q1.java'], changes: [{ code: ' M', path: 'src/Q1.java' }], behind: 0 },
      '/tree': { tree: TREE },
      '/file': { content: 'class Q1 { wip }\n', editable: false },
      '/tests': { latest: null, history: [] },
      '/feedback': { reviews: [], comments: [], prUrl: null },
    }[action];
    return route.fulfill({ json });
  });
  await page.goto('/workspace/?assignment=2&user=alice');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(page.locator('#repo-name')).toHaveText('hw1-alice — viewing as admin');
  await expect(page.locator('#notice')).toContainText("viewing alice's workspace as an admin");
  await expect(page.locator('#sync-status')).toHaveText('Admin view — 1 uncommitted file');
  await expect(page.locator('#readonly-banner')).toContainText('admin view');
  await expect(page.locator('.CodeMirror')).toContainText('class Q1 { wip }');
  await expect(page.getByRole('button', { name: 'Commit & push' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Run tests' })).toBeEnabled();
  expect([...users]).toEqual(['alice']);
});

test('a file opens read-only in a new window', async ({ page, context }) => {
  // Routes on the context so the popup is mocked too.
  await mockWorkspace(context, { locked: true, solution: true });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');

  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#popout-btn').click()]);
  await expect(popup).toHaveURL(/\/workspace\/file\/\?assignment=2&path=src%2FQ1\.java$/);
  await expect(popup.locator('#viewer-path')).toHaveText('src/Q1.java');
  await expect(popup.locator('#viewer-label')).toHaveText('Read-only');
  await expect(popup.locator('.CodeMirror')).toContainText('class Q1 {}');
  expect(await popup.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.getOption('readOnly'))).toBe(true);

  const [solutionPopup] = await Promise.all([page.waitForEvent('popup'), page.locator('#solution-popout-btn').click()]);
  await expect(solutionPopup.locator('#viewer-label')).toHaveText('Solution');
  await expect(solutionPopup.locator('.CodeMirror')).toContainText('class Q1 { solved }');
});

test('panel widths can be dragged, nudged, remembered and reset', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await mockWorkspace(page, { locked: true, solution: true });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  const width = sel => page.locator(sel).evaluate(el => Math.round(el.getBoundingClientRect().width));

  async function drag(handleSel, dx) {
    const box = await page.locator(handleSel).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
  }

  const solutionBefore = await width('#solution-pane');
  await drag('#solution-resizer', -80);
  await expect.poll(() => width('#solution-pane')).toBe(solutionBefore + 80);

  expect(await width('.tree-panel')).toBe(260);
  await drag('.resizer[data-resize="tree"]', 100);
  await expect.poll(() => width('.tree-panel')).toBe(360);

  await drag('.resizer[data-resize="feedback"]', -120);
  await expect.poll(() => width('.feedback-panel')).toBe(500);
  // Narrower editor area: the solution gave way so the editor keeps its minimum.
  expect(await width('.editor-body > .editor-pane:first-child')).toBeGreaterThanOrEqual(279);

  await page.locator('.resizer[data-resize="tree"]').focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => width('.tree-panel')).toBe(340);

  await page.reload();
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect.poll(() => width('.tree-panel')).toBe(340);
  await expect.poll(() => width('.feedback-panel')).toBe(500);

  await page.locator('.resizer[data-resize="tree"]').dblclick();
  await expect.poll(() => width('.tree-panel')).toBe(260);

  // The editor never gets squeezed below its minimum.
  await drag('.resizer[data-resize="tree"]', 2000);
  const editor = await width('.editor-panel');
  expect(editor).toBeGreaterThanOrEqual(280);
});

test('the workspace links to the repo on GitHub', async ({ page }) => {
  await mockWorkspace(page, { cloned: false });
  await page.goto('/workspace/?assignment=2');
  const link = page.getByRole('link', { name: 'Continue on GitHub ↗' });
  await expect(link).toHaveAttribute('href', 'https://github.com/my-org/hw1-test-student');
  await expect(link).toHaveAttribute('target', '_blank');
});

test('run program: no Run button without a main class', async ({ page }) => {
  await mockWorkspace(page);
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(page.getByRole('button', { name: 'Run program' })).toBeHidden();
  await expect(page.locator('#program-run')).toBeHidden();
});

test('run program: appears once a saved file gains a main, and goes when it loses it', async ({ page }) => {
  await mockWorkspace(page);
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(page.getByRole('button', { name: 'Run program' })).toBeHidden();

  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('class Q1 { public static void main(String[] a) {} }\n'));
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByRole('button', { name: 'Run program' })).toBeVisible();
  await expect(page.locator('#main-select')).toHaveValue('src/Q1.java');
  await page.locator('#run-args').fill('keep me');

  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('class Q1 { }\n'));
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByRole('button', { name: 'Run program' })).toBeHidden();
  await expect(page.locator('#program-run')).toBeHidden();

  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('class Q1 { static void main(String... a) {} }\n'));
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('#program-run')).toBeVisible();
  await expect(page.locator('#run-args')).toHaveValue('keep me');
});

test('run program: saves, sends args and stdin, and shows output and compile errors', async ({ page }) => {
  const state = await mockWorkspace(page, { mainClasses: [{ path: 'src/Q1.java', className: 'Q1' }] });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(page.locator('#main-select')).toHaveValue('src/Q1.java');

  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('class Q1 { edited }\n'));
  await page.locator('#run-args').fill('5 "two words"');
  await page.locator('#run-stdin').fill('hello');
  await page.getByRole('button', { name: 'Run program' }).click();
  await expect(page.locator('.program-stream')).toHaveText('got 5|two words / hello');
  await expect(page.locator('#program-output .ran-at')).toContainText('Q1 exited with code 0');
  expect(state.saves).toEqual([{ path: 'src/Q1.java', content: 'class Q1 { edited }\n' }]);
  expect(state.programRuns).toEqual([{ path: 'src/Q1.java', args: ['5', 'two words'], stdin: 'hello' }]);

  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('class Q1 { oops }\n'));
  await page.getByRole('button', { name: 'Run program' }).click();
  await expect(page.locator('#program-output .ran-at')).toContainText('Compilation failed');
  await expect(page.locator('.program-stream.stderr')).toContainText('cannot find symbol');
});

test('changed lines are marked against the latest commit, or an earlier one', async ({ page }) => {
  await mockWorkspace(page);
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  const summary = page.locator('#diff-summary');
  const compare = page.getByLabel('Compare with');
  await expect(summary).toHaveText('unchanged since last commit');
  await expect(compare).toHaveValue('HEAD');
  await expect(compare.locator('option').first()).toHaveText('Latest commit (aaaaaaa)');
  await expect(page.locator('.cm-diff-mark')).toHaveCount(0);

  // Typing updates the marks before saving.
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('class Q1 {\n  int add(int a, int b) { return a + b; }\n}\n'));
  await expect(summary).toHaveText('+3 −1 vs last commit');
  await expect(page.locator('.cm-diff-mark.modified')).toHaveCount(3);
  await expect(page.locator('.cm-diff-mark.modified').first()).toHaveAttribute('title', 'Was:\nclass Q1 {}');
  await expect(page.locator('.CodeMirror-code .cm-diff-modified')).toHaveCount(3);

  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('class Q1 {\n  int add(int a, int b) { return a + b; }\n}\n// done\n'));
  await expect(summary).toHaveText('+4 −1 vs last commit');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('#dirty-dot')).toBeHidden();

  // Committing moves "last commit" up, so nothing is marked.
  await page.getByRole('button', { name: 'Commit & push' }).click();
  await page.locator('#commit-message').fill('Solve Q1');
  await page.locator('#commit-confirm').click();
  await expect(page.locator('#notice')).toContainText('Pushed def5678');
  await expect(summary).toHaveText('unchanged since last commit');
  await expect(page.locator('.cm-diff-mark')).toHaveCount(0);
  await expect(page.locator('.tree-mark.modified')).toHaveCount(0);

  // An earlier commit marks the lines and the files changed since then.
  await compare.selectOption({ label: 'aaaaaaa · Template update' });
  await expect(summary).toHaveText('+4 −1 vs aaaaaaa');
  await expect(page.locator('.cm-diff-mark.modified')).toHaveCount(4);
  await expect(page.locator('.tree-mark.modified')).toHaveAttribute('title', 'Changed since aaaaaaa');

  await compare.selectOption({ label: 'Nothing' });
  await expect(summary).toHaveText('');
  await expect(page.locator('.cm-diff-mark')).toHaveCount(0);
  await expect(page.locator('.tree-mark.modified')).toHaveCount(0);
});

// Pastes text into the workspace editor the way a browser does, through a
// paste event on CodeMirror's hidden input.
function pasteInto(page, text) {
  return page.evaluate(t => {
    const input = document.querySelector('.CodeMirror').CodeMirror.getInputField();
    const data = new DataTransfer();
    data.setData('text/plain', t);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

const editorValue = page => page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.getValue());

test('pasting from outside the workspace is blocked and counted', async ({ page }) => {
  const state = await mockWorkspace(page);
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(page.locator('.activity-note')).toBeVisible();

  await page.locator('.CodeMirror').click();
  await pasteInto(page, 'int add(int a, int b) { return a + b; } // from a chatbot\n');
  await expect(page.locator('#notice')).toContainText('Pasting from outside the workspace is turned off');
  expect(await editorValue(page)).toBe('class Q1 {}\n');

  // A short paste (an identifier) still goes through.
  await pasteInto(page, 'add');
  expect(await editorValue(page)).toContain('add');

  // Saving sends the counts first: the blocked paste, never its text.
  await page.keyboard.type(' x');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('#dirty-dot')).toBeHidden();
  const rows = state.activity.flatMap(a => a.rows);
  expect(rows.reduce((n, r) => n + (r.blocked_pastes ?? 0), 0)).toBe(1);
  expect(rows.reduce((n, r) => n + (r.typed ?? 0), 0)).toBeGreaterThan(0);
  expect(JSON.stringify(state.activity)).not.toContain('chatbot');
});

test('text copied inside the workspace can be pasted', async ({ page }) => {
  const state = await mockWorkspace(page);
  state.files['src/Q1Test.java'] = 'class Q1Test {}\n// helper: int twice(int x) { return x + x; }\n';
  await page.goto('/workspace/?assignment=2');
  await page.locator('.tree-file-name[data-path="src/Q1Test.java"]').click();
  await expect(page.locator('#readonly-banner')).toBeVisible();
  const line = '// helper: int twice(int x) { return x + x; }';
  await page.evaluate(() => {
    const cm = document.querySelector('.CodeMirror').CodeMirror;
    cm.setSelection({ line: 1, ch: 0 }, { line: 1, ch: cm.getLine(1).length });
    const data = new DataTransfer();
    cm.getInputField().dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
  });

  await page.locator('.tree-file-name[data-path="src/Q1.java"]').click();
  await expect(page.locator('#readonly-banner')).toBeHidden();
  await page.locator('.CodeMirror').click();
  await pasteInto(page, line);
  expect(await editorValue(page)).toContain(line);
  await expect(page.locator('#notice')).not.toContainText('Pasting from outside');
});

const TIMED = { phase: 'ready', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z', limitMinutes: 60, startedAt: null, endsAt: null, remainingMs: null, submittedAt: null, submitSha: null };

test('timed assignments start on a second click and show a countdown', async ({ page }) => {
  const state = await mockWorkspace(page, { timed: TIMED });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('.timed-gate')).toContainText('60 minutes');
  await expect(page.locator('#editor-path')).toHaveCount(0);

  const start = page.locator('#start-btn');
  await start.click();
  await expect(start).toContainText('Start now');
  expect(state.started).toBe(0);
  await start.click();

  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  expect(state.started).toBe(1);
  await expect(page.locator('#timer')).toHaveText(/^(60:00|59:5\d) left$/);
  await expect(page.locator('#timer')).not.toHaveClass(/warn|urgent/);

  const submit = page.locator('#submit-btn');
  await submit.click();
  await expect(submit).toHaveText('Click again to end and submit');
  await submit.click();
  await expect(page.locator('#notice')).toContainText('Your work was submitted');
  await expect(page.locator('#notice')).toContainText('eeeeeee');
  expect(state.submitted).toBe(1);
  await expect(page.locator('#submit-btn')).toBeHidden();
});

test('a timed attempt near its end shows the urgent countdown', async ({ page }) => {
  await mockWorkspace(page, { timed: { ...TIMED, phase: 'in_progress', startedAt: '2026-12-01T00:00:00Z', remainingMs: 90 * 1000 } });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('#editor-path')).toHaveText('src/Q1.java');
  await expect(page.locator('#timer')).toHaveClass(/urgent/);
  await expect(page.locator('#timer')).toHaveText(/^1:[23]\d left$/);
});

test('timed assignments that have not opened show when they open', async ({ page }) => {
  await mockWorkspace(page, { timed: { ...TIMED, phase: 'not_open', opensAt: '2099-01-01T00:00:00Z' } });
  await page.goto('/workspace/?assignment=2');
  await expect(page.locator('.timed-gate')).toContainText('It opens');
  await expect(page.locator('#start-btn')).toHaveCount(0);
});
