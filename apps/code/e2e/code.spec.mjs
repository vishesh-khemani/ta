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
  await expect(page.locator('#user-badge')).toBeVisible();
  await expect(page.locator('#user-badge')).toContainText(STUDENT.github_username);
});

test('admin sees admin badge', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/runner/');
  await expect(page.locator('#admin-badge')).toBeVisible();
});

test('non-admin does not see admin badge', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  await expect(page.locator('#user-info')).toBeVisible();
  await expect(page.locator('#admin-badge')).toBeHidden();
});

test('non-admins can pick only C, C++, Java and Python', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=mips');
  await expect(page.locator('#language-select option')).toHaveText(['Java', 'Python', 'C++', 'C']);
  await expect(page.locator('#language-select')).toHaveValue('java');
});

test('admins can pick every language', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/runner/?lang=mips');
  await expect(page.locator('#language-select')).toHaveValue('mips');
  await expect(page.locator('#language-select option[value="javascript"]')).toHaveCount(1);
});

test('the server refuses other languages from non-admins', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  const status = await page.evaluate(async () => (await fetch('/api/run', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: 'javascript', code: 'console.log(1)' }),
  })).status);
  expect(status).toBe(403);
});

test('URL params pre-fill language and code', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=print%28%27hello%27%29');
  await expect(page.locator('#language-select')).toHaveValue('python');
});


// --- editor skeletons ---

const editorValue = page => page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.getValue());

test('editor starts Java with a class skeleton and swaps it when the language changes', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  await expect(page.locator('#language-select')).toHaveValue('java');
  expect(await editorValue(page)).toContain('public class Main {');

  await page.locator('#language-select').selectOption('cpp');
  expect(await editorValue(page)).toContain('int main() {');

  await page.locator('#language-select').selectOption('python');
  expect(await editorValue(page)).toBe('');
});

test('editor keeps edited code when the language changes', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  await page.locator('.CodeMirror').click();
  await page.keyboard.type('System.out.println(1);');
  await page.locator('#language-select').selectOption('cpp');
  expect(await editorValue(page)).toContain('System.out.println(1);');
});

test('editor auto-closes and highlights matching brackets', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  await page.locator('#language-select').selectOption('python');
  await page.locator('.CodeMirror').click();
  await page.keyboard.type('print(');
  expect(await editorValue(page)).toBe('print()');
  await expect(page.locator('.CodeMirror-matchingbracket')).toHaveCount(2);
});

// --- screen-reader accessibility ---

test('editor is a labelled contenteditable region so screen readers can read every line', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=a%20%3D%201%0Ab%20%3D%202');
  const region = page.locator('.CodeMirror [contenteditable="true"]');
  await expect(region).toHaveAttribute('aria-label', 'Code');
  await expect(region).toContainText('a = 1');
  await expect(region).toContainText('b = 2');
});

test('Esc leaves the editor so keyboard users are not trapped by Tab', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  await page.locator('.CodeMirror').click();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => !!document.activeElement.closest('.CodeMirror'))).toBe(false);
});

test('plain text mode swaps in a native textarea that keeps the code and is remembered', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=x%20%3D%201');
  await page.getByLabel('Plain text editor (screen-reader friendly)').check();
  await expect(page.locator('.CodeMirror')).toHaveCount(0);
  const textarea = page.locator('textarea#code-input');
  await expect(textarea).toBeVisible();
  await expect(textarea).toHaveValue('x = 1');
  await expect(textarea).toHaveAttribute('aria-label', 'Code');

  await textarea.press('End');
  await textarea.pressSequentially('\nprint(x)');
  await expect(textarea).toHaveValue('x = 1\nprint(x)');

  await page.reload();
  await expect(page.getByLabel('Plain text editor (screen-reader friendly)')).toBeChecked();
  await expect(page.locator('.CodeMirror')).toHaveCount(0);
  await expect(page.locator('textarea#code-input')).toHaveValue('x = 1');

  await page.getByLabel('Plain text editor (screen-reader friendly)').uncheck();
  expect(await editorValue(page)).toBe('x = 1');
});

// --- sync back to the poll page ---

test('playground posts edits back to the poll page that opened it', async ({ page, context, baseURL }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  // Stand-in for the poll page: records the messages it receives.
  await context.route('https://poll.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><script>window.msgs = []; addEventListener("message", e => msgs.push({ origin: e.origin, data: e.data }));</script>',
  }));
  await page.goto('https://poll.test/');
  const params = new URLSearchParams({ lang: 'python', code: 'x = 1', sync: 'tok', syncOrigin: 'https://poll.test' });
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(url => { window.open(url, 'playground'); }, `${baseURL}/runner/?${params}`),
  ]);
  await expect(popup.locator('#sync-hint')).toBeVisible();

  await popup.locator('.CodeMirror').click();
  await popup.keyboard.press('Control+End');
  await popup.keyboard.press('Enter');
  await popup.keyboard.type('print(x');
  await expect.poll(() => page.evaluate(() => msgs.at(-1)?.data)).toEqual({ type: 'playground-sync', token: 'tok', code: 'x = 1\nprint(x)' });
  expect(await page.evaluate(() => msgs.at(-1).origin)).toBe(new URL(baseURL).origin);

  // Switching away from the question's language stops syncing.
  const count = await page.evaluate(() => msgs.length);
  await popup.locator('#language-select').selectOption('java');
  await popup.locator('.CodeMirror').click();
  await popup.keyboard.type(' ');
  await popup.waitForTimeout(600);
  expect(await page.evaluate(() => msgs.length)).toBe(count);
});

test('playground without sync params shows no sync hint', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=x%20%3D%201');
  await expect(page.locator('#sync-hint')).toBeHidden();
});

// --- files ---

test('files are written next to the program so it can open them', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=x%20%3D%201');
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('print(open("scores.txt").read().strip())'));
  await page.click('#inputs-section > summary');
  await page.click('#add-file-btn');
  await page.locator('.file-name-input').fill('scores.txt');
  await page.locator('.file-content-input').fill('ava 4');
  await page.click('#run-btn');
  await expect(page.locator('#output-text')).toHaveText('ava 4', { timeout: 15_000 });
});

// --- inputs section ---

test('inputs section starts collapsed, and stays open after reload once opened', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python');
  await expect(page.locator('#user-badge')).toHaveText('test-student');
  await expect(page.locator('#stdin-input')).toBeHidden();
  await page.click('#inputs-section > summary');
  await expect(page.locator('#inputs-section')).toHaveAttribute('open');
  await expect(page.locator('#stdin-input')).toBeVisible();
  // The toggle event that saves the state fires after the click; wait for it before reloading.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('runner.inputsOpen'))).toBe('true');
  await page.reload();
  await expect(page.locator('#stdin-input')).toBeVisible();
  await page.click('#inputs-section > summary');
  await expect(page.locator('#stdin-input')).toBeHidden();
});

test('collapsed inputs are still sent with the run', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=x%20%3D%201');
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('print(input())'));
  await page.click('#inputs-section > summary');
  await page.locator('#stdin-input').fill('hi');
  await page.click('#inputs-section > summary');
  await page.click('#run-btn');
  await expect(page.locator('#output-text')).toHaveText('hi', { timeout: 15_000 });
});

test('inputs section is hidden for languages without program input', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/runner/?lang=mips');
  await expect(page.locator('#inputs-section')).toBeHidden();
});

// --- working directory files ---

test('a file the program writes can be viewed by name after the run', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=x%20%3D%201');
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('open("results.txt", "w").write("ava 4\\n")'));
  await page.click('#run-btn');
  await expect(page.locator('.workdir-chip')).toHaveText(['results.txt'], { timeout: 15_000 });
  await expect(page.locator('#view-file-text')).toBeHidden();
  await page.locator('#view-file-input').fill('results.txt');
  await expect(page.locator('#view-file-text')).toHaveText('ava 4');
});

test('clicking a listed file shows it, and a typed name survives a rerun', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=x%20%3D%201');
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('open("a.txt", "w").write("one")'));
  await page.click('#run-btn');
  await page.locator('.workdir-chip', { hasText: 'a.txt' }).click({ timeout: 15_000 });
  await expect(page.locator('#view-file-input')).toHaveValue('a.txt');
  await expect(page.locator('#view-file-text')).toHaveText('one');
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('open("a.txt", "w").write("two")'));
  await page.click('#run-btn');
  await expect(page.locator('#view-file-text')).toHaveText('two', { timeout: 15_000 });
});

test('naming a file that does not exist says so', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=x%20%3D%201');
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('print(1)'));
  await page.click('#run-btn');
  await expect(page.locator('#workdir-files-hint')).toHaveText(/No text files/, { timeout: 15_000 });
  await page.locator('#view-file-input').fill('nope.txt');
  await expect(page.locator('#view-file-text')).toHaveText(/No file named nope\.txt/);
});

// --- output streams ---

test('stdout and stderr are shown in separate panes', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python&code=x%20%3D%201');
  await page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.setValue('import sys\nprint("out")\nprint("err", file=sys.stderr)'));
  await page.click('#run-btn');
  await expect(page.locator('#output-text')).toHaveText('out', { timeout: 15_000 });
  await expect(page.locator('#stderr-text')).toHaveText('err');
  await expect(page.locator('#stdout-label')).toHaveText('stdout');
});

test('the compile and run commands are shown at the bottom of the output', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=java&code=' + encodeURIComponent('public class Main {\n  public static void main(String[] args) { System.out.println(args[0]); }\n}'));
  await expect(page.locator('#exit-badge')).toHaveText(/Exit/, { timeout: 20_000 });
  await page.locator('#inputs-section summary').click();
  await page.fill('#args-input', 'hi');
  await page.click('#run-btn');
  await expect(page.locator('#output-text')).toHaveText('hi', { timeout: 20_000 });
  await expect(page.locator('#commands-text')).toHaveText('$ javac Main.java -d . 2> stderr\n$ java -Xmx256m Main hi > stdout 2> stderr');
  const last = await page.locator('#output-panel > .output-block:not(.hidden)').last().getAttribute('id');
  expect(last).toBe('commands-block');
});

test('Java labels the streams System.out and System.err', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=java');
  await expect(page.locator('#stdout-label')).toHaveText('System.out');
  await expect(page.locator('#stderr-label')).toHaveText('System.err');
});

test('removing a file entry drops it from the run', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/');
  await page.click('#inputs-section > summary');
  await page.click('#add-file-btn');
  await expect(page.locator('.file-entry')).toHaveCount(1);
  await page.locator('.file-entry button').click();
  await expect(page.locator('.file-entry')).toHaveCount(0);
});

test('files section is hidden for languages without program input', async ({ page, context }) => {
  await context.addCookies([makeCookie(ADMIN)]);
  await page.goto('/runner/');
  await page.selectOption('#language-select', 'mips');
  await expect(page.locator('#files-field')).toBeHidden();
});

// --- multi-file sources ---

const setEditor = (page, code) =>
  page.evaluate(c => document.querySelector('.CodeMirror').CodeMirror.setValue(c), code);

test('a Java program can use a class from another source tab', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=java');
  await setEditor(page, 'public class Main {\n  public static void main(String[] args) {\n    System.out.println(new Node(3).value);\n  }\n}');
  await expect(page.locator('.source-tab-entry')).toHaveText('Main.java');
  await page.click('.source-tab-add');
  await page.locator('.source-tab-name').fill('Node.java');
  await setEditor(page, 'class Node {\n  int value;\n  Node(int v) { value = v; }\n}');
  await page.click('#run-btn');
  await expect(page.locator('#output-text')).toHaveText('3', { timeout: 30_000 });
});

test('a C++ program links a function from another source tab through a header', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=cpp');
  await setEditor(page, '#include <iostream>\n#include "list.h"\nint main() { std::cout << twice(21); }');
  await page.click('.source-tab-add');
  await expect(page.locator('.source-tab-name')).toHaveValue('helper.h');
  await page.locator('.source-tab-name').fill('list.h');
  await setEditor(page, 'int twice(int x);');
  await page.click('.source-tab-add');
  await page.locator('.source-tab-name').fill('list.cpp');
  await setEditor(page, '#include "list.h"\nint twice(int x) { return 2 * x; }');
  await page.click('#run-btn');
  await expect(page.locator('#output-text')).toHaveText('42', { timeout: 30_000 });
  // Sources aren't listed as files the program left behind.
  await expect(page.locator('#workdir-files-hint')).not.toContainText('list.h');
});

test('?sources= opens extra source tabs and runs them with ?code=', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  const sources = [
    { name: 'list.h', content: 'int twice(int x);' },
    { name: 'list.cpp', content: '#include "list.h"\nint twice(int x) { return 2 * x; }' },
  ];
  const params = new URLSearchParams({
    lang: 'cpp',
    code: '#include <iostream>\n#include "list.h"\nint main() { std::cout << twice(21); }',
    sources: JSON.stringify(sources),
  });
  await page.goto(`/runner/?${params}`);
  await expect(page.locator('#output-text')).toHaveText('42', { timeout: 30_000 });
  await expect(page.locator('.source-tab-label')).toHaveText(['code.cpp', 'list.h', 'list.cpp']);
  await page.locator('.source-tab-label', { hasText: 'list.cpp' }).click();
  await expect(page.locator('.CodeMirror')).toContainText('return 2 * x;');
});

test('switching source tabs keeps each file, and removing one returns to the entry file', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=cpp');
  await setEditor(page, 'int main() { return 0; }');
  await page.click('.source-tab-add');
  await setEditor(page, '// header');
  await page.click('.source-tab-entry');
  const value = () => page.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.getValue());
  expect(await value()).toBe('int main() { return 0; }');
  await page.locator('.source-tab-label', { hasText: 'helper.h' }).click();
  expect(await value()).toBe('// header');
  await page.click('.source-tab-remove');
  await expect(page.locator('.source-tab-label')).toHaveCount(1);
  expect(await value()).toBe('int main() { return 0; }');
});

test('source tabs are hidden for single-file languages', async ({ page, context }) => {
  await context.addCookies([makeCookie(STUDENT)]);
  await page.goto('/runner/?lang=python');
  await expect(page.locator('#user-badge')).toHaveText('test-student');
  await expect(page.locator('#source-tabs')).toBeHidden();
  await page.selectOption('#language-select', 'java');
  await expect(page.locator('#source-tabs')).toBeVisible();
});
