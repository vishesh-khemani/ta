import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { WorkspaceHandler, parseStatus } from '../server/handlers/api/workspaceHandler.mjs';
import { makeWorkspaceStore } from '../server/store/workspaceStore.mjs';

const ORG = 'course-org';
const STUDENT = 'alice';

// Without inherited GIT_* variables, so the pre-commit hook's GIT_INDEX_FILE
// and GIT_AUTHOR_* can't leak into these scratch repos.
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv }).trim();
}

// A bare "GitHub" repo for alice plus a workspace root and store.
function setup({ status = 'PUBLISHED', editable = ['src/Q1.java'], solutionUser = null, archivedAt = null, assignmentExtra = {}, handlerOptions = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-ws-test-'));
  const remotes = path.join(root, 'remotes');
  const seed = path.join(root, 'seed');
  fs.mkdirSync(path.join(seed, 'src'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'src', 'Q1.java'), 'class Q1 {}\n');
  fs.writeFileSync(path.join(seed, 'src', 'Q1Test.java'), 'class Q1Test {}\n');
  git(seed, 'init', '--quiet', '-b', 'main');
  git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.');
  git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  const bare = path.join(remotes, ORG, `hw1-${STUDENT}`);
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  git(root, 'clone', '--quiet', '--bare', seed, bare);
  if (solutionUser) {
    const solved = path.join(root, 'solved');
    git(root, 'clone', '--quiet', seed, solved);
    fs.writeFileSync(path.join(solved, 'src', 'Q1.java'), 'class Q1 { solved }\n');
    git(solved, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-am', 'solve');
    git(root, 'clone', '--quiet', '--bare', solved, path.join(remotes, ORG, `hw1-${solutionUser}`));
  }

  const assignment = {
    id: 7, course_id: 3, status, repo_prefix: 'hw1', template_repo: 'hw1-template',
    github_org: ORG, solution_github_user: solutionUser, archived_at: archivedAt, ...assignmentExtra,
  };
  const runs = [];
  const programRuns = [];
  const feedbackCalls = [];
  const handler = new WorkspaceHandler({
    getAssignmentWithCourse: id => (id === 7 ? assignment : null),
    getAcceptance: ({ github_user }) => (github_user === STUDENT || github_user === solutionUser
      ? { repo_url: `https://github.com/${ORG}/hw1-${github_user}`, pr_url: `https://github.com/${ORG}/hw1-${github_user}/pull/1` } : null),
    isAdmin: req => req.user.github_username === 'boss',
    workspaceStore: makeWorkspaceStore(path.join(root, 'courses.db')),
    workspacesDir: path.join(root, 'workspaces'),
    remoteUrl: (org, repo) => path.join(remotes, org, repo),
    editableFiles: async () => editable,
    authorEmail: async login => `1+${login}@users.noreply.github.com`,
    listFeedback: async (org, repo, prUrl) => {
      feedbackCalls.push([org, repo, prUrl]);
      return { reviews: [{ id: 1, bodyHtml: '<p>Graded</p>' }], comments: [{ id: 2, path: 'src/Q1.java', line: 1 }] };
    },
    findMainClasses: dir => (fs.existsSync(path.join(dir, 'src', 'Q1.java')) ? [{ path: 'src/Q1.java', className: 'Q1', projectDir: '', language: 'java' }] : []),
    runMain: async (dir, opts) => {
      programRuns.push({ dir, opts, source: fs.readFileSync(path.join(dir, opts.path), 'utf8'), test: fs.readFileSync(path.join(dir, 'src', 'Q1Test.java'), 'utf8') });
      return { stdout: `hello ${opts.args.join(',')} ${opts.stdin}`, stderr: '', output: '', exitCode: 0, compileFailed: false, className: 'Q1' };
    },
    runTests: async (dir) => {
      runs.push(dir);
      const passed = fs.readFileSync(path.join(dir, 'src', 'Q1.java'), 'utf8').includes('add');
      return { packages: [{ name: 'hw', suites: [{ name: 'Q1Test', cases: [
        { name: 'compiles', status: 'passed' },
        { name: 'adds', status: passed ? 'passed' : 'failed', message: passed ? null : 'expected 3' },
      ] }] }], run_error: null };
    },
    ...handlerOptions,
  });
  return { root, bare, handler, assignment, runs, programRuns, feedbackCalls, wsDir: path.join(root, 'workspaces', '7', STUDENT) };
}

async function call(handlerFn, { method = 'GET', url, user = STUDENT, body } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method, url, user: { github_username: user, sub: 1 } });
  const res = {
    status: null, body: null,
    writeHead(status) { this.status = status; },
    end(text = '') { this.body = text ? JSON.parse(text) : null; },
  };
  await handlerFn(req, res);
  return res;
}

const base = '/api/assignments/7/workspace';

async function cloned(opts) {
  const ctx = setup(opts);
  const res = await call(ctx.handler.clone(), { method: 'POST', url: `${base}/clone` });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return ctx;
}

test('parseStatus reads porcelain -z output, skipping rename sources', () => {
  assert.deepEqual(parseStatus(' M src/A.java\0?? new.txt\0R  b.txt\0a.txt\0'), [
    { code: ' M', path: 'src/A.java' },
    { code: '??', path: 'new.txt' },
    { code: 'R ', path: 'b.txt' },
  ]);
});

test('status before cloning reports cloned:false and the editable files', async () => {
  const { handler, root } = setup();
  try {
    const res = await call(handler.status(), { url: base });
    assert.equal(res.status, 200);
    assert.equal(res.body.cloned, false);
    assert.deepEqual(res.body.editableFiles, ['src/Q1.java']);
    assert.equal(res.body.writable, true);
    assert.equal(res.body.repoUrl, `https://github.com/${ORG}/hw1-${STUDENT}`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a student without an acceptance gets 403', async () => {
  const { handler, root } = setup();
  try {
    const res = await call(handler.status(), { url: base, user: 'mallory' });
    assert.equal(res.status, 403);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('an archived course is hidden from students but not from an admin', async () => {
  const { handler, root } = setup({ archivedAt: '2026-12-22 12:00:00' });
  try {
    assert.equal((await call(handler.status(), { url: base })).status, 404);
    const res = await call(handler.status(), { url: `${base}?user=${STUDENT}`, user: 'boss' });
    assert.equal(res.status, 200);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('PREVIEW is hidden from everyone but the solution user', async () => {
  const { handler, root } = setup({ status: 'PREVIEW', solutionUser: 'sol' });
  try {
    assert.equal((await call(handler.status(), { url: base })).status, 404);
    const res = await call(handler.status(), { url: base, user: 'sol' });
    assert.equal(res.status, 200);
    assert.equal(res.body.writable, true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('clone keeps the token-bearing URL out of .git/config', async () => {
  const { root, wsDir } = await cloned();
  try {
    assert.ok(fs.existsSync(path.join(wsDir, 'src', 'Q1.java')));
    assert.equal(git(wsDir, 'remote', 'get-url', 'origin'), path.join(root, 'remotes', ORG, `hw1-${STUDENT}`));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the workspace is always the caller\'s own repo', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    // Bob has no acceptance, and there is no URL parameter naming a repo.
    const res = await call(handler.file(), { url: `${base}/file?path=src/Q1.java`, user: 'bob' });
    assert.equal(res.status, 403);
    assert.ok(wsDir.endsWith(path.join('7', STUDENT)));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('file reports whether the file is editable', async () => {
  const { handler, root } = await cloned();
  try {
    const editable = await call(handler.file(), { url: `${base}/file?path=src/Q1.java` });
    assert.equal(editable.body.editable, true);
    assert.equal(editable.body.content, 'class Q1 {}\n');
    const readOnly = await call(handler.file(), { url: `${base}/file?path=src/Q1Test.java` });
    assert.equal(readOnly.body.editable, false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('saving an editable file works, including through path tricks', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    const res = await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=./src/x/../Q1.java`, body: { content: 'class Q1 { add }\n' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(fs.readFileSync(path.join(wsDir, 'src', 'Q1.java'), 'utf8'), 'class Q1 { add }\n');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('saving a non-editable file is refused', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    for (const p of ['src/Q1Test.java', '../../etc/passwd', '.git/config', 'src/New.java']) {
      const res = await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=${encodeURIComponent(p)}`, body: { content: 'x' } });
      assert.equal(res.status, 403, p);
    }
    assert.equal(fs.readFileSync(path.join(wsDir, 'src', 'Q1Test.java'), 'utf8'), 'class Q1Test {}\n');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('no editable files makes the workspace read-only', async () => {
  const { handler, root } = await cloned({ editable: [] });
  try {
    const status = await call(handler.status(), { url: base });
    assert.equal(status.body.writable, false);
    const res = await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'x' } });
    assert.equal(res.status, 403);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('LOCKED refuses save and commit but still runs tests', async () => {
  const ctx = await cloned();
  try {
    ctx.assignment.status = 'LOCKED';
    const save = await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'x' } });
    assert.equal(save.status, 403);
    const commit = await call(ctx.handler.commit(), { method: 'POST', url: `${base}/commit`, body: { message: 'm' } });
    assert.equal(commit.status, 403);
    const run = await call(ctx.handler.runTests(), { method: 'POST', url: `${base}/tests/run` });
    assert.equal(run.status, 200);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('test runs report a delta against the previous run', async () => {
  const { handler, root } = await cloned();
  try {
    const first = await call(handler.runTests(), { method: 'POST', url: `${base}/tests/run` });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.delta.passed, 1);
    assert.deepEqual(first.body.delta.stillFailing, ['hw/Q1Test/adds']);

    await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { add }\n' } });
    const second = await call(handler.runTests(), { method: 'POST', url: `${base}/tests/run` });
    assert.deepEqual(second.body.delta.newlyPassing, ['hw/Q1Test/adds']);
    assert.equal(second.body.delta.previousPassed, 1);
    assert.equal(second.body.dirty, true);

    const list = await call(handler.listTests(), { url: `${base}/tests` });
    assert.equal(list.body.history.length, 2);
    assert.equal(list.body.latest.passed, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('tests never see changes to non-editable files', async () => {
  const { handler, root, wsDir, runs } = await cloned();
  try {
    fs.writeFileSync(path.join(wsDir, 'src', 'Q1Test.java'), 'tampered');
    fs.writeFileSync(path.join(wsDir, 'extra.txt'), 'new');
    await call(handler.runTests(), { method: 'POST', url: `${base}/tests/run` });
    assert.equal(runs.length, 1);
    assert.equal(fs.readFileSync(path.join(wsDir, 'src', 'Q1Test.java'), 'utf8'), 'class Q1Test {}\n');
    assert.equal(fs.existsSync(path.join(wsDir, 'extra.txt')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('commit pushes only editable files, authored by the student', async () => {
  const { handler, root, bare, wsDir } = await cloned();
  try {
    await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { add }\n' } });
    fs.writeFileSync(path.join(wsDir, 'src', 'Q1Test.java'), 'tampered');
    const res = await call(handler.commit(), { method: 'POST', url: `${base}/commit`, body: { message: 'Solve Q1' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    assert.equal(git(bare, 'log', '-1', '--format=%an <%ae>|%s', 'main'), `${STUDENT} <1+${STUDENT}@users.noreply.github.com>|Solve Q1`);
    assert.equal(git(bare, 'show', '--name-only', '--format=', 'main'), 'src/Q1.java');
    assert.equal(git(bare, 'show', 'main:src/Q1Test.java'), 'class Q1Test {}');
    assert.equal(res.body.sha, git(bare, 'rev-parse', 'main'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('commit with nothing changed is a 400', async () => {
  const { handler, root } = await cloned();
  try {
    const res = await call(handler.commit(), { method: 'POST', url: `${base}/commit`, body: { message: 'm' } });
    assert.equal(res.status, 400);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('commit rebases onto newer remote commits', async () => {
  const { handler, root, bare } = await cloned();
  try {
    const other = path.join(root, 'other');
    git(root, 'clone', '--quiet', bare, other);
    fs.writeFileSync(path.join(other, 'README.md'), 'template update\n');
    git(other, 'add', '.');
    git(other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'Push template update');
    git(other, 'push', '--quiet', 'origin', 'main');

    const status = await call(handler.status(), { url: base });
    assert.equal(status.body.behind, 1);

    await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { add }\n' } });
    const res = await call(handler.commit(), { method: 'POST', url: `${base}/commit`, body: { message: 'Solve Q1' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(git(bare, 'log', '--format=%s', 'main').split('\n').slice(0, 2).join('|'), 'Solve Q1|Push template update');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('pull with a conflicting edit returns 409 and keeps the local edit', async () => {
  const { handler, root, bare, wsDir } = await cloned();
  try {
    const other = path.join(root, 'other');
    git(root, 'clone', '--quiet', bare, other);
    fs.writeFileSync(path.join(other, 'src', 'Q1.java'), 'class Q1 { remote }\n');
    git(other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-am', 'remote edit');
    git(other, 'push', '--quiet', 'origin', 'main');

    await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { local }\n' } });
    const res = await call(handler.pull(), { method: 'POST', url: `${base}/pull` });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(fs.readFileSync(path.join(wsDir, 'src', 'Q1.java'), 'utf8'), 'class Q1 { local }\n');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('discard restores an editable file', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'changed' } });
    const res = await call(handler.discard(), { method: 'POST', url: `${base}/discard?path=src/Q1.java` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(fs.readFileSync(path.join(wsDir, 'src', 'Q1.java'), 'utf8'), 'class Q1 {}\n');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('SOLUTION lets a student read the solution repo\'s version of a file', async () => {
  const { handler, root } = setup({ status: 'SOLUTION', solutionUser: 'sol' });
  try {
    const status = await call(handler.status(), { url: base });
    assert.equal(status.body.solutionAvailable, true);
    assert.equal(status.body.writable, false);

    const res = await call(handler.solutionFile(), { url: `${base}/solution-file?path=src/Q1.java` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.content, 'class Q1 { solved }\n');

    const missing = await call(handler.solutionFile(), { url: `${base}/solution-file?path=src/Nope.java` });
    assert.deepEqual(missing.body, { missing: true });
    const escape = await call(handler.solutionFile(), { url: `${base}/solution-file?path=../alice/src/Q1.java` });
    assert.equal(escape.status, 403);
    const gitDir = await call(handler.solutionFile(), { url: `${base}/solution-file?path=.git/config` });
    assert.equal(gitDir.status, 403);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the solution is not available before SOLUTION, or to the solution user', async () => {
  const ctx = setup({ status: 'LOCKED', solutionUser: 'sol' });
  try {
    const locked = await call(ctx.handler.solutionFile(), { url: `${base}/solution-file?path=src/Q1.java` });
    assert.equal(locked.status, 403);
    assert.equal((await call(ctx.handler.status(), { url: base })).body.solutionAvailable, false);

    ctx.assignment.status = 'SOLUTION';
    const own = await call(ctx.handler.solutionFile(), { url: `${base}/solution-file?path=src/Q1.java`, user: 'sol' });
    assert.equal(own.status, 403);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('feedback returns the caller\'s posted PR feedback, cached briefly', async () => {
  const { handler, root, feedbackCalls } = setup();
  try {
    const res = await call(handler.feedback(), { url: `${base}/feedback` });
    assert.equal(res.status, 200);
    assert.equal(res.body.reviews[0].bodyHtml, '<p>Graded</p>');
    assert.equal(res.body.prUrl, `https://github.com/${ORG}/hw1-${STUDENT}/pull/1`);
    await call(handler.feedback(), { url: `${base}/feedback` });
    assert.equal(feedbackCalls.length, 1);
    await call(handler.feedback(), { url: `${base}/feedback?refresh=true` });
    assert.deepEqual(feedbackCalls[1], [ORG, `hw1-${STUDENT}`, `https://github.com/${ORG}/hw1-${STUDENT}/pull/1`]);

    const other = await call(handler.feedback(), { url: `${base}/feedback`, user: 'mallory' });
    assert.equal(other.status, 403);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('an admin can view a student\'s workspace and run its tests, read-only', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    const asBoss = { user: 'boss' };
    const status = await call(handler.status(), { url: `${base}?user=${STUDENT}`, ...asBoss });
    assert.equal(status.status, 200, JSON.stringify(status.body));
    assert.equal(status.body.asAdmin, true);
    assert.equal(status.body.githubUser, STUDENT);
    assert.equal(status.body.writable, false);
    assert.equal(status.body.locked, false);

    const file = await call(handler.file(), { url: `${base}/file?path=src/Q1.java&user=${STUDENT}`, ...asBoss });
    assert.equal(file.body.content, 'class Q1 {}\n');
    assert.equal(file.body.editable, false);

    const save = await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java&user=${STUDENT}`, body: { content: 'x' }, ...asBoss });
    assert.equal(save.status, 403);
    const commit = await call(handler.commit(), { method: 'POST', url: `${base}/commit?user=${STUDENT}`, body: { message: 'm' }, ...asBoss });
    assert.equal(commit.status, 403);
    const reset = await call(handler.clone(), { method: 'POST', url: `${base}/clone?reset=true&user=${STUDENT}`, ...asBoss });
    assert.equal(reset.status, 403);
    assert.ok(fs.existsSync(path.join(wsDir, 'src', 'Q1.java')));

    const run = await call(handler.runTests(), { method: 'POST', url: `${base}/tests/run?user=${STUDENT}`, ...asBoss });
    assert.equal(run.status, 200);
    const history = await call(handler.listTests(), { url: `${base}/tests` });
    assert.equal(history.body.history.length, 0); // the student's baseline is untouched
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('only admins may name another student\'s workspace', async () => {
  const { handler, root } = setup();
  try {
    const res = await call(handler.status(), { url: `${base}?user=${STUDENT}`, user: 'mallory' });
    assert.equal(res.status, 403);
    const missing = await call(handler.status(), { url: `${base}?user=nobody`, user: 'boss' });
    assert.equal(missing.status, 404);
    const bad = await call(handler.status(), { url: `${base}?user=../x`, user: 'boss' });
    assert.equal(bad.status, 403);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('status lists the main classes once cloned', async () => {
  const { handler, root } = await cloned();
  try {
    const res = await call(handler.status(), { url: base });
    assert.deepEqual(res.body.mainClasses, [{ path: 'src/Q1.java', className: 'Q1', language: 'java' }]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('run executes a main class on a snapshot with the saved edits and no stray changes', async () => {
  const { handler, root, wsDir, programRuns } = await cloned();
  try {
    await call(handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { edited }\n' } });
    fs.writeFileSync(path.join(wsDir, 'src', 'Q1Test.java'), 'tampered');
    const res = await call(handler.runProgram(), { method: 'POST', url: `${base}/run`, body: { path: 'src/Q1.java', args: ['a', 'b c'], stdin: 'in' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { stdout: 'hello a,b c in', stderr: '', exitCode: 0, compileFailed: false, className: 'Q1', timedOut: false });
    assert.equal(programRuns.length, 1);
    const [run] = programRuns;
    assert.notEqual(run.dir, wsDir);
    assert.equal(run.source, 'class Q1 { edited }\n');
    assert.equal(run.test, 'class Q1Test {}\n');
    assert.deepEqual({ org: run.opts.org, templateRepo: run.opts.templateRepo }, { org: ORG, templateRepo: 'hw1-template' });
    assert.equal(fs.existsSync(run.dir), false); // scratch copy removed
    const history = await call(handler.listTests(), { url: `${base}/tests` });
    assert.equal(history.body.history.length, 0); // runs aren't test runs
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('run rejects files without a main and bad input', async () => {
  const { handler, root, programRuns } = await cloned();
  try {
    const noMain = await call(handler.runProgram(), { method: 'POST', url: `${base}/run`, body: { path: 'src/Q1Test.java' } });
    assert.equal(noMain.status, 400);
    const escape = await call(handler.runProgram(), { method: 'POST', url: `${base}/run`, body: { path: '../x/Q1.java' } });
    assert.equal(escape.status, 400);
    const badArgs = await call(handler.runProgram(), { method: 'POST', url: `${base}/run`, body: { path: 'src/Q1.java', args: 'a b' } });
    assert.equal(badArgs.status, 400);
    assert.equal(programRuns.length, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('run works read-only: when locked and for admins', async () => {
  const ctx = await cloned();
  try {
    ctx.assignment.status = 'LOCKED';
    const locked = await call(ctx.handler.runProgram(), { method: 'POST', url: `${base}/run`, body: { path: 'src/Q1.java' } });
    assert.equal(locked.status, 200, JSON.stringify(locked.body));
    const admin = await call(ctx.handler.runProgram(), { method: 'POST', url: `${base}/run?user=${STUDENT}`, user: 'boss', body: { path: 'src/Q1.java' } });
    assert.equal(admin.status, 200, JSON.stringify(admin.body));
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('run before cloning is a 404', async () => {
  const { handler, root } = setup();
  try {
    const res = await call(handler.runProgram(), { method: 'POST', url: `${base}/run`, body: { path: 'src/Q1.java' } });
    assert.equal(res.status, 404);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('commits lists the history newest first', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    fs.writeFileSync(path.join(wsDir, 'src', 'Q1.java'), 'class Q1 { add }\n');
    git(wsDir, '-c', 'user.name=alice', '-c', 'user.email=a@a', 'commit', '--quiet', '-am', 'Start Q1');
    const res = await call(handler.commits(), { url: `${base}/commits` });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.commits.map(c => [c.subject, c.author]), [['Start Q1', 'alice'], ['init', 't']]);
    assert.equal(res.body.commits[0].sha, git(wsDir, 'rev-parse', 'HEAD'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('diff lists files changed since a commit, uncommitted and untracked included', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    const init = git(wsDir, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(wsDir, 'src', 'Q1Test.java'), 'class Q1Test { more }\n');
    git(wsDir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-am', 'template update');
    const head = git(wsDir, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(wsDir, 'src', 'Q1.java'), 'class Q1 { add }\n');
    fs.writeFileSync(path.join(wsDir, 'notes.txt'), 'hi\n');

    const sinceInit = await call(handler.diff(), { url: `${base}/diff?base=${init}` });
    assert.equal(sinceInit.status, 200, JSON.stringify(sinceInit.body));
    assert.deepEqual(sinceInit.body.files, ['notes.txt', 'src/Q1.java', 'src/Q1Test.java']);
    const sinceHead = await call(handler.diff(), { url: `${base}/diff?base=${head}` });
    assert.deepEqual(sinceHead.body.files, ['notes.txt', 'src/Q1.java']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('base-file returns a file as it was at a commit', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    const init = git(wsDir, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(wsDir, 'src', 'Q1.java'), 'class Q1 { add }\n');
    const old = await call(handler.baseFile(), { url: `${base}/base-file?base=${init}&path=./src/Q1.java` });
    assert.deepEqual(old.body, { content: 'class Q1 {}\n' });
    const missing = await call(handler.baseFile(), { url: `${base}/base-file?base=${init}&path=src/New.java` });
    assert.deepEqual(missing.body, { missing: true });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('diff and base-file refuse anything but a commit sha in the workspace, and paths outside it', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    const init = git(wsDir, 'rev-parse', 'HEAD');
    assert.equal((await call(handler.diff(), { url: `${base}/diff?base=HEAD` })).status, 400);
    assert.equal((await call(handler.diff(), { url: `${base}/diff?base=--output=x` })).status, 400);
    assert.equal((await call(handler.diff(), { url: `${base}/diff?base=${'0'.repeat(40)}` })).status, 404);
    const blob = git(wsDir, 'rev-parse', 'HEAD:src/Q1.java');
    assert.equal((await call(handler.baseFile(), { url: `${base}/base-file?base=${blob}&path=src/Q1.java` })).status, 404);
    assert.equal((await call(handler.baseFile(), { url: `${base}/base-file?base=${init}&path=../x` })).status, 403);
    assert.equal((await call(handler.baseFile(), { url: `${base}/base-file?base=${init}&path=.git/config` })).status, 403);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('an admin can compare a student\'s workspace with a commit', async () => {
  const { handler, root, wsDir } = await cloned();
  try {
    const init = git(wsDir, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(wsDir, 'src', 'Q1.java'), 'class Q1 { add }\n');
    const res = await call(handler.diff(), { url: `${base}/diff?base=${init}&user=${STUDENT}`, user: 'boss' });
    assert.deepEqual(res.body.files, ['src/Q1.java']);
    assert.equal((await call(handler.commits(), { url: `${base}/commits?user=${STUDENT}`, user: 'mallory' })).status, 403);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Edit activity

test('a save records what changed, against the typing reported before it', async () => {
  const ctx = await cloned();
  try {
    const key = { assignment_id: 7, github_user: STUDENT };
    let res = await call(ctx.handler.activity(), { method: 'POST', url: `${base}/activity`, body: { rows: [
      { path: 'src/Q1.java', ago_ms: 1000, typed: 12, changes: 12, active_ms: 5000 },
      { path: 'src/Q1Test.java', typed: 500 }, // not editable: dropped
      { path: '../etc/passwd', typed: 500 },
    ] } });
    assert.equal(res.status, 200);
    assert.equal(res.body.recorded, 1);
    res = await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { int add; }\n' } });
    assert.equal(res.status, 200);
    // Saving the same content again records nothing.
    await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { int add; }\n' } });
    const big = `class Q1 {\n${'  int x = 1;\n'.repeat(40)}}\n`;
    await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: big } });
    const saves = ctx.handler._store.listSaves(key);
    assert.equal(saves.length, 2);
    assert.deepEqual([saves[0].added_chars, saves[0].explained_chars], [10, 12]);
    assert.ok(saves[1].added_chars > 500, String(saves[1].added_chars));
    assert.equal(saves[1].explained_chars, 0);
    const [bucket] = ctx.handler._store.listActivity(key);
    assert.equal(bucket.typed_chars, 12);
    assert.match(bucket.bucket_start, /:00\.000Z$/);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('activity from an admin view or a locked assignment is accepted and dropped', async () => {
  const ctx = await cloned();
  try {
    let res = await call(ctx.handler.activity(), { method: 'POST', url: `${base}/activity?user=${STUDENT}`, user: 'boss', body: { rows: [{ path: 'src/Q1.java', typed: 5 }] } });
    assert.deepEqual([res.status, res.body.recorded], [200, 0]);
    ctx.assignment.status = 'LOCKED';
    res = await call(ctx.handler.activity(), { method: 'POST', url: `${base}/activity`, body: { rows: [{ path: 'src/Q1.java', typed: 5 }] } });
    assert.deepEqual([res.status, res.body.recorded], [200, 0]);
    assert.deepEqual(ctx.handler._store.listActivity({ assignment_id: 7, github_user: STUDENT }), []);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('activity rejects a body without rows', async () => {
  const ctx = await cloned();
  try {
    const res = await call(ctx.handler.activity(), { method: 'POST', url: `${base}/activity`, body: { typed: 5 } });
    assert.equal(res.status, 400);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

// Timed assignments

function memoryAttempts() {
  const attempts = new Map();
  const overrides = new Map();
  const k = ({ assignment_id, github_user }) => `${assignment_id}/${github_user.toLowerCase()}`;
  return {
    attempts, overrides,
    get: key => attempts.get(k(key)) ?? null,
    start: a => { if (!attempts.has(k(a))) attempts.set(k(a), { ...a, submitted_at: null, submit_sha: null, submit_error: null, submit_tries: 0 }); return attempts.get(k(a)); },
    override: key => overrides.get(k(key)) ?? null,
    submit: ({ submitted_at, submit_sha, ...key }) => { const a = attempts.get(k(key)); if (!a || a.submitted_at) return false; Object.assign(a, { submitted_at, submit_sha }); return true; },
    fail: ({ error, ...key }) => { const a = attempts.get(k(key)); a.submit_error = error; a.submit_tries++; },
    listDue: ({ before, maxTries }) => [...attempts.values()].filter(a => !a.submitted_at && a.ends_at <= before && a.submit_tries < maxTries),
  };
}

const T0 = Date.parse('2027-01-10T09:00:00.000Z');
const TIMED = { opens_at: '2027-01-10T09:00:00.000Z', closes_at: '2027-01-10T12:00:00.000Z', time_limit_minutes: 60 };

function timedSetup({ now = T0 + 5 * 60_000 } = {}) {
  const clock = { now };
  const attempts = memoryAttempts();
  const ended = [];
  const ctx = setup({
    assignmentExtra: TIMED,
    handlerOptions: { attempts, now: () => clock.now, onAttemptEnded: async (id, user) => { ended.push([id, user]); } },
  });
  return { ...ctx, clock, attempts, ended };
}

test('timed: before Start only status and start work, and status says when it ends', async () => {
  const ctx = timedSetup();
  try {
    let res = await call(ctx.handler.status(), { url: base });
    assert.equal(res.status, 200);
    assert.equal(res.body.timed.phase, 'ready');
    assert.equal(res.body.timed.limitMinutes, 60);
    assert.equal(res.body.writable, false);
    for (const [fn, method, url] of [[ctx.handler.clone(), 'POST', '/clone'], [ctx.handler.tree(), 'GET', '/tree'], [ctx.handler.file(), 'GET', '/file?path=src/Q1.java'], [ctx.handler.submit(), 'POST', '/submit']]) {
      res = await call(fn, { method, url: `${base}${url}` });
      assert.equal(res.status, 403, url);
      assert.equal(res.body.phase, 'ready');
    }
    // An admin can look (there's nothing to see before the student starts).
    res = await call(ctx.handler.status(), { url: `${base}?user=${STUDENT}`, user: 'boss' });
    assert.equal(res.status, 200);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('timed: Start clones, starts the clock once, and the workspace becomes writable', async () => {
  const ctx = timedSetup();
  try {
    let res = await call(ctx.handler.start(), { method: 'POST', url: `${base}/start` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.timed.phase, 'in_progress');
    assert.equal(res.body.timed.endsAt, '2027-01-10T10:05:00.000Z');
    assert.equal(res.body.timed.remainingMs, 60 * 60_000);
    assert.ok(fs.existsSync(path.join(ctx.wsDir, '.git')));
    ctx.clock.now += 60_000;
    res = await call(ctx.handler.start(), { method: 'POST', url: `${base}/start` });
    assert.equal(res.body.timed.endsAt, '2027-01-10T10:05:00.000Z', 'starting again changes nothing');
    res = await call(ctx.handler.status(), { url: base });
    assert.equal(res.body.writable, true);
    res = await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { add }\n' } });
    assert.equal(res.status, 200);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('timed: Start is refused before the window opens and after it closes', async () => {
  for (const [now, phase] of [[T0 - 1000, 'not_open'], [Date.parse(TIMED.closes_at), 'closed']]) {
    const ctx = timedSetup({ now });
    try {
      const res = await call(ctx.handler.start(), { method: 'POST', url: `${base}/start` });
      assert.equal(res.status, 403);
      assert.equal(res.body.phase, phase);
      assert.equal(ctx.attempts.attempts.size, 0);
    } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
  }
});

test('timed: an override gives more time, past the close', async () => {
  const ctx = timedSetup({ now: Date.parse('2027-01-10T11:30:00.000Z') });
  try {
    ctx.attempts.overrides.set(`7/${STUDENT}`, { time_limit_minutes: 90 });
    const res = await call(ctx.handler.start(), { method: 'POST', url: `${base}/start` });
    // 90 minutes from 11:30, within the close moved 30 minutes to 12:30.
    assert.equal(res.body.timed.endsAt, '2027-01-10T12:30:00.000Z');
    assert.equal(res.body.timed.closesAt, '2027-01-10T12:30:00.000Z');
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('timed: after the end saves are taken during the grace period only, and commit is refused', async () => {
  const ctx = timedSetup();
  try {
    await call(ctx.handler.start(), { method: 'POST', url: `${base}/start` });
    ctx.clock.now = Date.parse('2027-01-10T10:05:05.000Z');
    let res = await call(ctx.handler.status(), { url: base });
    assert.equal(res.body.timed.phase, 'ended');
    assert.equal(res.body.timed.submitting, true);
    assert.equal(res.body.writable, false);
    res = await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { add }\n' } });
    assert.equal(res.status, 200, 'within the grace period');
    res = await call(ctx.handler.commit(), { method: 'POST', url: `${base}/commit`, body: { message: 'late' } });
    assert.equal(res.status, 403);
    assert.match(res.body.error, /time .* is up/);
    ctx.clock.now = Date.parse('2027-01-10T10:05:20.000Z');
    res = await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { later }\n' } });
    assert.equal(res.status, 403);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('timed: the sweep commits saved work once the time and grace are up, then grants access', async () => {
  const ctx = timedSetup();
  try {
    await call(ctx.handler.start(), { method: 'POST', url: `${base}/start` });
    await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { add }\n' } });
    fs.writeFileSync(path.join(ctx.wsDir, 'src', 'Q1Test.java'), 'class Q1Test { tampered }\n');
    ctx.clock.now = Date.parse('2027-01-10T10:05:10.000Z');
    assert.deepEqual(await ctx.handler.submitDueAttempts(), [], 'still in the grace period');
    ctx.clock.now = Date.parse('2027-01-10T10:05:20.000Z');
    const results = await ctx.handler.submitDueAttempts();
    assert.deepEqual(results, [{ assignment_id: 7, github_user: STUDENT }]);
    assert.equal(git(ctx.bare, 'log', '-1', '--format=%s %an'), `Auto-submit at time limit ${STUDENT}`);
    assert.equal(git(ctx.bare, 'show', 'HEAD:src/Q1.java'), 'class Q1 { add }');
    assert.equal(git(ctx.bare, 'show', 'HEAD:src/Q1Test.java'), 'class Q1Test {}');
    const attempt = ctx.attempts.get({ assignment_id: 7, github_user: STUDENT });
    assert.equal(attempt.submit_sha, git(ctx.bare, 'rev-parse', 'HEAD'));
    assert.deepEqual(ctx.ended, [[7, STUDENT]]);
    assert.deepEqual(await ctx.handler.submitDueAttempts(), [], 'only once');
    const res = await call(ctx.handler.status(), { url: base });
    assert.equal(res.body.timed.submittedAt, '2027-01-10T10:05:20.000Z');
    assert.equal(res.body.timed.submitting, false);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('timed: a failed push is recorded and retried by the next sweep', async () => {
  const ctx = timedSetup();
  try {
    await call(ctx.handler.start(), { method: 'POST', url: `${base}/start` });
    await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { add }\n' } });
    const moved = `${ctx.bare}.away`;
    fs.renameSync(ctx.bare, moved);
    ctx.clock.now = Date.parse('2027-01-10T10:06:00.000Z');
    const [failed] = await ctx.handler.submitDueAttempts();
    assert.ok(failed.error);
    const attempt = ctx.attempts.get({ assignment_id: 7, github_user: STUDENT });
    assert.equal(attempt.submitted_at, null);
    assert.equal(attempt.submit_tries, 1);
    fs.renameSync(moved, ctx.bare);
    assert.deepEqual(await ctx.handler.submitDueAttempts(), [{ assignment_id: 7, github_user: STUDENT }]);
    assert.equal(git(ctx.bare, 'show', 'HEAD:src/Q1.java'), 'class Q1 { add }');
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('timed: Submit now ends the attempt early', async () => {
  const ctx = timedSetup();
  try {
    await call(ctx.handler.start(), { method: 'POST', url: `${base}/start` });
    await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { add }\n' } });
    let res = await call(ctx.handler.submit(), { method: 'POST', url: `${base}/submit` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.timed.phase, 'ended');
    assert.equal(git(ctx.bare, 'log', '-1', '--format=%s'), 'Submit');
    res = await call(ctx.handler.submit(), { method: 'POST', url: `${base}/submit` });
    assert.equal(res.status, 409);
    res = await call(ctx.handler.saveFile(), { method: 'PUT', url: `${base}/file?path=src/Q1.java`, body: { content: 'class Q1 { more }\n' } });
    assert.equal(res.status, 403);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});

test('timed: the solution user is never timed', async () => {
  const ctx = timedSetup();
  try {
    ctx.assignment.solution_github_user = STUDENT;
    const res = await call(ctx.handler.status(), { url: base });
    assert.equal(res.body.timed, null);
    assert.equal(res.body.writable, true);
  } finally { fs.rmSync(ctx.root, { recursive: true, force: true }); }
});
