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
  return { name: 'poll_token', value: makeJWT(user), domain: cookieDomain, path: '/' };
}

const ADMIN = {
  github_username: process.env.TEST_ADMIN_USERNAME || 'vishesh-khemani',
  github_name: process.env.TEST_ADMIN_NAME || 'Vishesh Khemani',
  github_avatar_url: '',
};

const STUDENT = { github_username: 'test-student', github_name: 'Test Student', github_avatar_url: '' };

const adminBearer = () => ({ Authorization: `Bearer ${makeJWT(ADMIN)}` });

test.beforeEach(async ({ request }) => {
  // Silently end any session left over from a previous test.
  try {
    await request.post('/api/poll/session', { data: { action: 'end' }, headers: adminBearer(), timeout: 3000 });
  } catch {}
});

test('home page shows user profile', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/');
  await expect(page.locator('#real-name')).toContainText(ADMIN.github_name);
  await expect(page.locator('#github-username')).toHaveText(`@${ADMIN.github_username}`);
  await expect(page.locator('#admin-badge')).toBeVisible();
  await expect(page.locator('#go-btn')).toBeVisible();
});

test('admin dashboard shows no active session', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/poll/');
  await expect(page.locator('#no-session-state')).toBeVisible();
  await expect(page.locator('#start-session-btn')).toBeVisible();
});

test('admin can start a session', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/poll/');
  await expect(page.locator('#start-session-btn')).toBeVisible();
  await page.locator('#start-session-btn').click();
  await expect(page.locator('#active-session-state')).toBeVisible();
  await expect(page.locator('#session-code')).not.toBeEmpty();
  await expect(page.locator('#no-session-state')).toBeHidden();
});

test('admin can end a session', async ({ page, request, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await request.post('/api/poll/session', { data: { action: 'start' }, headers: adminBearer() });
  await page.goto('/poll/');
  await expect(page.locator('#active-session-state')).toBeVisible();

  await page.locator('#end-session-btn').click();
  await expect(page.locator('#no-session-state')).toBeVisible();
  await expect(page.locator('#active-session-state')).toBeHidden();
});

test('student live page shows no-session when no session active', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/poll/live/');
  await expect(page.locator('#no-session-state')).toBeVisible();
});

test('student live page shows join prompt when session is active', async ({ page, request, context }) => {
  await request.post('/api/poll/session', { data: { action: 'start' }, headers: adminBearer() });
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/poll/live/');
  await expect(page.locator('#join-state')).toBeVisible();
  await expect(page.locator('#join-code-input')).toBeVisible();
});

test('student can join a session and see waiting state', async ({ page, request, context }) => {
  const res = await request.post('/api/poll/session', { data: { action: 'start' }, headers: adminBearer() });
  const { session } = await res.json();

  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/poll/live/');
  await expect(page.locator('#join-state')).toBeVisible();
  await page.locator('#join-code-input').fill(session.code);
  await page.locator('#join-btn').click();
  await expect(page.locator('#waiting-state')).toBeVisible();
});

// --- helpers ---

async function startSession(request) {
  const res = await request.post('/api/poll/session', { data: { action: 'start' }, headers: adminBearer() });
  return (await res.json()).session;
}

async function setQuestion(request, question) {
  await request.post('/api/poll/question', { data: { set_by_username: ADMIN.github_username, ...question }, headers: adminBearer() });
}

async function joinSession(page, code) {
  await page.goto('/poll/live/');
  await expect(page.locator('#join-state')).toBeVisible();
  await page.locator('#join-code-input').fill(code);
  await page.locator('#join-btn').click();
}

// --- admin sets a question via the UI ---

test('admin can set a multiple-choice question', async ({ page, request, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await startSession(request);

  await page.goto('/poll/question/');
  await expect(page.locator('[type="submit"]')).toBeEnabled();

  await page.locator('#question-text').fill('What is 2 + 2?');
  await page.locator('#choices-list input[type="text"]').nth(0).fill('3');
  await page.locator('#choices-list input[type="text"]').nth(1).fill('4');

  await page.locator('[type="submit"]').click();
  await expect(page).toHaveURL('/poll/');
});

test('admin can set an open-ended question', async ({ page, request, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await startSession(request);

  await page.goto('/poll/question/');
  await expect(page.locator('[type="submit"]')).toBeEnabled();

  await page.locator('#question-type').selectOption('open-ended');
  await page.locator('#question-text').fill('Explain recursion.');

  await page.locator('[type="submit"]').click();
  await expect(page).toHaveURL('/poll/');
});

// --- admin page counts down the question's time estimate ---

test('admin page counts down a question with minutes, then shows overtime', async ({ page, request, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await startSession(request);
  await setQuestion(request, { type: 'open-ended', question_text: 'Explain recursion.', minutes: 2 });

  await page.goto('/poll/');
  const timer = page.locator('#question-timer');
  await expect(timer).toHaveText(/^⏱ 1:5\d$/);
  await expect(timer).not.toHaveClass(/overtime/);

  // 0.02 min = 1.2 s: the timer runs out and counts overtime
  await setQuestion(request, { type: 'open-ended', question_text: 'Explain loops.', minutes: 0.02 });
  await expect(timer).toHaveText(/^⏱ \+0:0\d$/, { timeout: 10000 });
  await expect(timer).toHaveClass(/overtime/);
});

test('admin page shows no timer for a question without minutes', async ({ page, request, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await startSession(request);
  await setQuestion(request, { type: 'open-ended', question_text: 'Explain recursion.' });

  await page.goto('/poll/');
  await expect(page.locator('#live-question-text')).toHaveText('Explain recursion.');
  await expect(page.locator('#question-timer')).toBeHidden();
});

// --- student sees the live question ---

test('student sees a multiple-choice question', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, {
    type: 'multiple-choice',
    question_text: 'What is 2 + 2?',
    choices: ['3', '4', '5'],
  });

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);

  await expect(page.locator('#question-state')).toBeVisible();
  await expect(page.locator('#question-text')).toContainText('What is 2 + 2?');
  await expect(page.locator('.choice-btn')).toHaveCount(3);
});

test('student sees an open-ended question', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, { type: 'open-ended', question_text: 'Explain recursion.' });

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);

  await expect(page.locator('#question-state')).toBeVisible();
  await expect(page.locator('#question-text')).toContainText('Explain recursion');
  await expect(page.locator('#open-ended-form')).toBeVisible();
});

// --- student submits an answer ---

test('student can submit a multiple-choice answer', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, {
    type: 'multiple-choice',
    question_text: 'What is 2 + 2?',
    choices: ['3', '4', '5'],
  });

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);
  await expect(page.locator('#question-state')).toBeVisible();

  await page.locator('.choice-btn').nth(1).click(); // "B. 4"
  await expect(page.locator('#submitted-state')).toBeVisible();
  await expect(page.locator('#submitted-answer')).toContainText('B. 4');
});

test('admin can set a multi-select question and the dashboard tallies every pick', async ({ page, browser, request, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  const session = await startSession(request);

  await page.goto('/poll/question/');
  await expect(page.locator('[type="submit"]')).toBeEnabled();
  await page.locator('#question-text').fill('Which are sorting algorithms?');
  await page.locator('#add-choice').click();
  await page.locator('#choices-list input[type="text"]').nth(0).fill('Quicksort');
  await page.locator('#choices-list input[type="text"]').nth(1).fill('Dijkstra');
  await page.locator('#choices-list input[type="text"]').nth(2).fill('Merge sort');
  await page.locator('#multi-select').check();
  await page.locator('[type="submit"]').click();
  await expect(page).toHaveURL('/poll/');
  await expect(page.locator('#live-question-hint')).toBeVisible();

  const studentContext = await browser.newContext();
  await studentContext.addCookies([makeCookie(STUDENT)]);
  const student = await studentContext.newPage();
  await joinSession(student, session.code);
  await expect(student.locator('#multi-select-hint')).toBeVisible();
  await expect(student.locator('#submit-choices-btn')).toBeDisabled();

  // Clicking toggles rather than submitting.
  await student.locator('.choice-btn').nth(0).click();
  await expect(student.locator('#submit-choices-btn')).toBeEnabled();
  await student.locator('.choice-btn').nth(0).click();
  await expect(student.locator('#submit-choices-btn')).toBeDisabled();
  await student.locator('.choice-btn').nth(0).click();
  await student.locator('.choice-btn').nth(1).click();
  await student.locator('.choice-btn').nth(1).click();
  await student.locator('.choice-btn').nth(2).click();
  await expect(student.locator('#submitted-state')).toBeHidden();
  await expect(student.locator('.choice-btn').nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(student.locator('.choice-btn').nth(1)).toHaveAttribute('aria-pressed', 'false');

  await student.locator('#submit-choices-btn').click();
  await expect(student.locator('#submitted-answer')).toHaveText('A. Quicksort, C. Merge sort');

  // Change restores the selection.
  await student.locator('#change-answer-btn').click();
  await expect(student.locator('.choice-btn.selected')).toHaveCount(2);
  await expect(student.locator('#submit-choices-btn')).toBeEnabled();
  await studentContext.close();

  await page.reload();
  await page.locator('#submissions-toggle').click();
  await expect(page.locator('#submissions-list')).toContainText('A. Quicksort — 1');
  await expect(page.locator('#submissions-list')).toContainText('B. Dijkstra — 0');
  await expect(page.locator('#submissions-list')).toContainText('C. Merge sort — 1');
});

test('student can submit an open-ended answer', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, { type: 'open-ended', question_text: 'Explain recursion.' });

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);
  await expect(page.locator('#open-ended-form')).toBeVisible();
  await expect(page.locator('#submit-answer-btn')).toBeDisabled();
  await page.locator('#response-text').fill('   ');
  await expect(page.locator('#submit-answer-btn')).toBeDisabled();

  await page.locator('#response-text').fill('A function that calls itself.');
  await expect(page.locator('#submit-answer-btn')).toBeEnabled();
  await page.locator('#submit-answer-btn').click();
  await expect(page.locator('#submitted-state')).toBeVisible();
  await expect(page.locator('#submitted-answer')).toContainText('A function that calls itself.');
});

// --- coding questions ---

const codingEditorValue = page => page.evaluate(() => document.querySelector('#coding-form .CodeMirror').CodeMirror.getValue());

test('Java coding question without starter code starts from a class skeleton', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, { type: 'coding', question_text: 'Print 42.', language: 'java' });

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);
  await expect(page.locator('#coding-form .CodeMirror')).toBeVisible();
  expect(await codingEditorValue(page)).toContain('public class Main {');
  // The editor is created while hidden; make sure it actually renders its lines.
  await expect(page.locator('#coding-form .CodeMirror-line').first()).toHaveText('public class Main {');
});

test('coding question shows starter code and submits the edited code', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, { type: 'coding', question_text: 'Fix add.', language: 'python', starter_code: 'def add(a, b):\n    pass' });

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);
  await expect(page.locator('#coding-form .CodeMirror')).toBeVisible();
  expect(await codingEditorValue(page)).toBe('def add(a, b):\n    pass');
  await expect(page.locator('#submit-coding-btn')).toBeDisabled();

  await page.locator('#coding-form .CodeMirror').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('  # done');
  await expect(page.locator('#submit-coding-btn')).toBeEnabled();
  await page.locator('#submit-coding-btn').click();
  await expect(page.locator('#submitted-state')).toBeVisible();

  await page.locator('#change-answer-btn').click();
  expect(await codingEditorValue(page)).toBe('def add(a, b):\n    pass  # done');
});

test('admin responses highlight how a coding answer differs from the starter code', async ({ page, request, context }) => {
  await startSession(request);
  await setQuestion(request, { type: 'coding', question_text: 'Fix add.', language: 'python', starter_code: 'def add(a, b):\n    pass\n' });
  const res = await request.post('/api/poll/submission', {
    data: { response_text: 'def add(a, b):\n    """Sum."""\n    return a + b' },
    headers: { Authorization: `Bearer ${makeJWT(STUDENT)}` },
  });
  expect(res.ok()).toBe(true);

  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/poll/');
  await page.locator('#submissions-toggle').click();
  const code = page.locator('.response-row .response-code');
  await expect(code).toBeVisible();
  await expect(code.locator('.code-line.same')).toHaveText(['def add(a, b):']);
  await expect(code.locator('.code-line.removed')).toHaveText(['    pass']);
  await expect(code.locator('.code-line.added')).toHaveText(['    """Sum."""', '    return a + b']);
});

for (const [language, body, added] of [
  ['java', 'public class Main {\n  public static void main(String[] args) {\n    System.out.println(42);\n  }\n}', '    System.out.println(42);'],
  ['cpp', '#include <iostream>\n\nint main() {\n  std::cout << 42;\n  return 0;\n}', '  std::cout << 42;'],
]) {
  test(`admin responses highlight a ${language} answer against the editor skeleton when there is no starter code`, async ({ page, request, context }) => {
    await startSession(request);
    await setQuestion(request, { type: 'coding', question_text: 'Print 42.', language });
    const res = await request.post('/api/poll/submission', {
      data: { response_text: body },
      headers: { Authorization: `Bearer ${makeJWT(STUDENT)}` },
    });
    expect(res.ok()).toBe(true);

    await context.addCookies([makeCookie(ADMIN)]);
    await page.goto('/poll/');
    await page.locator('#submissions-toggle').click();
    const code = page.locator('.response-row .response-code');
    await expect(code.locator('.code-line.added')).toHaveText([added]);
    await expect(code.locator('.code-line.removed')).toHaveCount(0);
  });
}

test('coding answer can be written in plain text mode for screen readers', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, { type: 'coding', question_text: 'Fix add.', language: 'python', starter_code: 'def add(a, b):\n    pass' });

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);
  await expect(page.locator('#coding-form .CodeMirror [contenteditable="true"]')).toHaveAttribute('aria-label', 'Your code');

  await page.getByLabel('Plain text editor (screen-reader friendly)').check();
  await expect(page.locator('#coding-form .CodeMirror')).toHaveCount(0);
  const textarea = page.locator('textarea#coding-response-text');
  await expect(textarea).toHaveValue('def add(a, b):\n    pass');
  await textarea.fill('def add(a, b):\n    return a + b');
  await page.locator('#submit-coding-btn').click();
  await expect(page.locator('#submitted-state')).toBeVisible();

  await page.locator('#change-answer-btn').click();
  await expect(textarea).toHaveValue('def add(a, b):\n    return a + b');
});

test('code snippet in the question text is shown as a code block', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, {
    type: 'multiple-choice',
    question_text: 'What does this code print?\n\n```cpp\nint x = 10;\nstd::cout << x;\n```',
    choices: ['10', '0'],
  });

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);
  await expect(page.locator('#question-text pre code')).toHaveText('int x = 10;\nstd::cout << x;');
});

test('edits made in the playground sync back to the poll answer', async ({ page, request, context }) => {
  const session = await startSession(request);
  await setQuestion(request, { type: 'coding', question_text: 'Print 42.', language: 'java' });

  // Stand-in for the playground: posts the real edit, then one with a wrong token
  // that the poll page must ignore.
  await context.route('https://code.visheshk.org/runner/**', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><script>
      const p = new URLSearchParams(location.search);
      opener.postMessage({ type: 'playground-sync', token: p.get('sync'), code: 'class Main { /* from playground */ }' }, p.get('syncOrigin'));
      opener.postMessage({ type: 'playground-sync', token: 'wrong', code: 'ignored' }, p.get('syncOrigin'));
    </script>`,
  }));

  await context.addCookies([makeCookie(STUDENT)]);
  await joinSession(page, session.code);
  await expect(page.locator('#coding-form .CodeMirror')).toBeVisible();
  await expect(page.locator('#coding-sync-note')).toBeHidden();

  await Promise.all([page.waitForEvent('popup'), page.locator('#coding-playground-link').click()]);
  await expect.poll(() => codingEditorValue(page)).toBe('class Main { /* from playground */ }');
  await expect(page.locator('#coding-sync-note')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await codingEditorValue(page)).toBe('class Main { /* from playground */ }');

  await page.locator('#submit-coding-btn').click();
  await expect(page.locator('#submitted-answer')).toContainText('from playground');
});
