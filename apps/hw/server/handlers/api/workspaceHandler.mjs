import { existsSync, mkdirSync, rmSync, unlinkSync } from 'fs';
import { cp, mkdir, rm } from 'fs/promises';
import { join, dirname, sep } from 'path';
import { tmpdir } from 'os';
import { randomBytes } from 'crypto';
import {
  buildTree, readRepoFile, writeRepoFile, normalizeRepoPath, resolveRepoPath, RepoPathError, MAX_FILE_BYTES,
} from '../../../../../shared/server/repoFiles.mjs';
import { findMainClasses as defaultFindMainClasses, checkRunInput } from '../../../../../shared/server/tests/mainRunner.mjs';
import { testDelta, summarize } from '../../testDelta.mjs';
import { runGit } from '../../git.mjs';
import { saveDiff } from '../../saveDiff.mjs';
import { isTimed, attemptPhase, computeEndsAt, effectiveClose, effectiveLimitMinutes, acceptsSaves, SUBMIT_GRACE_MS } from '../../attemptTiming.mjs';

const GIT_TIMEOUT_MS = 2 * 60 * 1000;
const GITHUB_USER = /^[A-Za-z0-9-]+$/;
const SOLUTION_REFRESH_MS = 5 * 60 * 1000;
const FEEDBACK_TTL_MS = 60 * 1000;
const MAX_COMMITS = 50;
const COMMIT_SHA = /^[0-9a-f]{40}$/;
// The auto-submit sweep gives up on an attempt after this many failures.
const MAX_SUBMIT_TRIES = 20;

// Edit activity reports (POST .../workspace/activity). The workspace sends
// what piled up since its last report, at least every minute.
const MAX_ACTIVITY_ROWS = 200;
const ACTIVITY_BUCKET_MS = 60 * 1000;
const MAX_ACTIVITY_AGE_MS = 2 * 60 * 1000;
// Per file and minute. Typing caps well above any human's speed (the
// fast-typing flag starts far lower), so a forged report can't explain much.
const ACTIVITY_LIMITS = {
  typed: 6000, paste: 200_000, history: 200_000, deleted: 1_000_000, max_paste: 200_000,
  changes: 100_000, active_ms: ACTIVITY_BUCKET_MS, blocked_pastes: 1000, blocked_chars: 10_000_000,
};

function clampCount(value, max) {
  return Number.isFinite(value) ? Math.min(Math.max(Math.round(value), 0), max) : 0;
}

// Validates an activity report: { rows: [{ path, ago_ms, typed, paste,
// history, deleted, max_paste, changes, active_ms, blocked_pastes,
// blocked_chars }] } -> store rows on the server's clock, for editable files
// only. ago_ms is how long before the report the row's minute started.
export function parseActivityRows(body, { now = Date.now(), editable }) {
  if (!Array.isArray(body?.rows)) throw new HttpError(400, 'rows must be a list');
  if (body.rows.length > MAX_ACTIVITY_ROWS) throw new HttpError(413, 'too many rows');
  const rows = new Map();
  for (const r of body.rows) {
    const path = normalizeRepoPath(typeof r?.path === 'string' ? r.path : '');
    if (!path || !editable.has(path)) continue;
    const at = now - clampCount(r.ago_ms, MAX_ACTIVITY_AGE_MS);
    const bucket_start = new Date(at - (at % ACTIVITY_BUCKET_MS)).toISOString();
    const key = `${path}\0${bucket_start}`;
    const row = rows.get(key) ?? {
      file_path: path, bucket_start, typed_chars: 0, paste_chars: 0, history_chars: 0, deleted_chars: 0,
      max_paste: 0, changes: 0, active_ms: 0, blocked_pastes: 0, blocked_chars: 0,
    };
    const add = (col, field) => { row[col] = Math.min(row[col] + clampCount(r[field], ACTIVITY_LIMITS[field]), ACTIVITY_LIMITS[field]); };
    add('typed_chars', 'typed');
    add('paste_chars', 'paste');
    add('history_chars', 'history');
    add('deleted_chars', 'deleted');
    add('changes', 'changes');
    add('active_ms', 'active_ms');
    add('blocked_pastes', 'blocked_pastes');
    add('blocked_chars', 'blocked_chars');
    row.max_paste = Math.max(row.max_paste, clampCount(r.max_paste, ACTIVITY_LIMITS.max_paste));
    rows.set(key, row);
  }
  return [...rows.values()];
}

// GitHub logins are case-insensitive.
function isSameGithubUser(a, b) {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// `git status --porcelain -z` entries: { code: 'XY', path }. Renames carry a
// second (source) path, which is skipped.
export function parseStatus(output) {
  const parts = output.split('\0').filter(Boolean);
  const entries = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i].slice(0, 2);
    entries.push({ code, path: parts[i].slice(3) });
    if (code[0] === 'R' || code[0] === 'C') i++;
  }
  return entries;
}

// Runs fn after every earlier fn for the same key has settled.
function makeMutex() {
  const tails = new Map();
  return (key, fn) => {
    const run = (tails.get(key) ?? Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return run;
  };
}

function makeSemaphore(limit) {
  let active = 0;
  const waiting = [];
  return async fn => {
    if (active >= limit) await new Promise(resolve => waiting.push(resolve));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

// A student's server-side working copy of their assignment repo: browse,
// edit the graded files, run the tests in the sandbox and commit to GitHub.
// The repo is always derived from the logged-in user, never from the URL.
export class WorkspaceHandler {
  constructor({
    getAssignmentWithCourse, getAcceptance, workspaceStore, workspacesDir, isAdmin = () => false,
    remoteUrl, secret = null, editableFiles, authorEmail, runTests, runMain = null, findMainClasses = defaultFindMainClasses,
    listFeedback = null, maxConcurrentRuns = 2,
    attempts = null, onAttemptEnded = null, now = () => Date.now(),
  }) {
    this._getAssignmentWithCourse = getAssignmentWithCourse;
    this._getAcceptance = getAcceptance;
    this._store = workspaceStore;
    this._isAdmin = isAdmin; // (req) -> may open any student's workspace (?user=)
    this._workspacesDir = workspacesDir;
    this._remoteUrl = remoteUrl; // (org, repo, { auth }) -> clone/push URL
    this._secret = secret; // masked out of git error messages
    this._editableFiles = editableFiles; // async (user, courseId, assignmentId) -> paths
    this._authorEmail = authorEmail; // async (login) -> commit email
    this._runTests = runTests; // async (dir, { org, templateRepo }) -> shared test runner results
    this._runMain = runMain; // async (dir, { org, templateRepo, path, args, stdin }) -> program output
    this._findMainClasses = findMainClasses; // (dir) -> [{ path, className, language }]
    this._lock = makeMutex();
    this._testSlot = makeSemaphore(maxConcurrentRuns);
    this._solutionFetchedAt = new Map(); // assignmentId -> ms
    this._listFeedback = listFeedback; // async (org, repo, prUrl) -> { reviews, comments }
    this._feedbackCache = new Map(); // ws.key -> { data, expires }
    // Timed assignments: { get, start, override, submit, fail, listDue } over
    // the course store's attempts and time overrides.
    this._attempts = attempts;
    this._onAttemptEnded = onAttemptEnded; // async (assignmentId, githubUser) -> grants repo access
    this._now = now;
  }

  status()    { return this._wrap((req, res, ws) => this._status(req, res, ws), { beforeStart: true }); }
  clone()     { return this._wrap((req, res, ws) => this._clone(req, res, ws)); }
  pull()      { return this._wrap((req, res, ws) => this._pull(req, res, ws)); }
  tree()      { return this._wrap((req, res, ws) => this._tree(req, res, ws)); }
  file()      { return this._wrap((req, res, ws) => this._file(req, res, ws)); }
  saveFile()  { return this._wrap((req, res, ws) => this._saveFile(req, res, ws)); }
  discard()   { return this._wrap((req, res, ws) => this._discard(req, res, ws)); }
  runTests()  { return this._wrap((req, res, ws) => this._runTestsHandler(req, res, ws)); }
  runProgram() { return this._wrap((req, res, ws) => this._runProgram(req, res, ws)); }
  listTests() { return this._wrap((req, res, ws) => this._listTests(req, res, ws)); }
  commit()    { return this._wrap((req, res, ws) => this._commit(req, res, ws)); }
  solutionFile() { return this._wrap((req, res, ws) => this._solutionFile(req, res, ws)); }
  feedback()  { return this._wrap((req, res, ws) => this._feedback(req, res, ws)); }
  commits()   { return this._wrap((req, res, ws) => this._commits(req, res, ws)); }
  diff()      { return this._wrap((req, res, ws) => this._diff(req, res, ws)); }
  baseFile()  { return this._wrap((req, res, ws) => this._baseFile(req, res, ws)); }
  activity()  { return this._wrap((req, res, ws) => this._activity(req, res, ws)); }
  start()     { return this._wrap((req, res, ws) => this._start(req, res, ws), { beforeStart: true }); }
  submit()    { return this._wrap((req, res, ws) => this._submit(req, res, ws)); }

  // beforeStart: the route works before a timed assignment is started (only
  // status and start do, so nothing of the assignment is seen early).
  _wrap(fn, { beforeStart = false } = {}) {
    return async (req, res) => {
      try {
        const ws = this._workspace(req);
        if (ws.timing?.gated && !beforeStart) {
          throw new HttpError(403, 'press Start to begin this timed assignment', { phase: ws.timing.phase });
        }
        await fn(req, res, ws);
      } catch (err) {
        const status = err instanceof HttpError || err instanceof RepoPathError ? err.status
          : err.code === 'ENOENT' ? 404 : 500;
        if (status >= 500) {
          // Git's stderr otherwise reaches only the browser.
          const path = new URL(req.url, 'http://localhost').pathname;
          console.error(`[workspace] ${req.method} ${path} (${req.user?.github_username ?? '?'}) ${status}: ${this._mask(err.stack ?? err.message)}`);
        }
        this._json(res, status, { error: this._mask(err.message), ...(err.extra ?? {}) });
      }
    };
  }

  _json(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  _mask(message) {
    return this._secret ? String(message).replaceAll(this._secret, '***') : String(message);
  }

  // Everything a request needs about the caller's own workspace, or an
  // HttpError when they have none. Admins may name another student with
  // ?user=; their view is read-only and leaves no trace in the student's state.
  _workspace(req) {
    const url = new URL(req.url, 'http://localhost');
    const m = url.pathname.match(/^\/api\/assignments\/(\d+)\/workspace/);
    if (!m) throw new HttpError(400, 'invalid id');
    const assignmentId = parseInt(m[1], 10);
    const target = url.searchParams.get('user');
    const asAdmin = !!target && !isSameGithubUser(target, req.user?.github_username);
    if (asAdmin && !this._isAdmin(req)) throw new HttpError(403, 'forbidden');
    const githubUser = asAdmin ? target : req.user?.github_username;
    if (!githubUser || !GITHUB_USER.test(githubUser)) throw new HttpError(403, 'forbidden');
    return this._buildWorkspace(assignmentId, githubUser, { asAdmin, user: req.user, seesArchived: this._isAdmin(req) });
  }

  // The workspace of a student, for the auto-submit sweep (no request).
  _workspaceFor(assignmentId, githubUser) {
    return this._buildWorkspace(assignmentId, githubUser, {
      asAdmin: false, user: { github_username: githubUser, sub: 0 }, seesArchived: true,
    });
  }

  _buildWorkspace(assignmentId, githubUser, { asAdmin, user, seesArchived }) {
    const assignment = this._getAssignmentWithCourse(assignmentId);
    const isSolutionUser = isSameGithubUser(assignment?.solution_github_user, githubUser);
    // An archived course is hidden from everyone but admins.
    const visible = assignment && (!assignment.archived_at || seesArchived) && (
      ['PUBLISHED', 'LOCKED', 'SOLUTION'].includes(assignment.status)
      || (assignment.status === 'PREVIEW' && isSolutionUser));
    if (!visible) throw new HttpError(404, 'assignment not found');
    if (!assignment.repo_prefix || !assignment.github_org) throw new HttpError(422, 'assignment has no repo');
    const acceptance = this._getAcceptance({ assignment_id: assignmentId, github_user: githubUser });
    if (!acceptance?.repo_url) throw new HttpError(asAdmin ? 404 : 403, asAdmin ? `${githubUser} has not accepted this assignment` : 'accept the assignment first');

    const open = assignment.status === 'PUBLISHED' || (assignment.status === 'PREVIEW' && isSolutionUser);
    const timing = isSolutionUser ? null : this._timing(assignment, githubUser, { asAdmin });
    const writable = !asAdmin && open && (!timing || timing.phase === 'in_progress');
    return {
      assignmentId,
      courseId: assignment.course_id,
      githubUser,
      user,
      org: assignment.github_org,
      repo: `${assignment.repo_prefix}-${githubUser}`,
      templateRepo: assignment.template_repo,
      // Once the solution is opened, students may read the solution user's repo.
      solutionRepo: assignment.status === 'SOLUTION' && assignment.solution_github_user && !isSolutionUser
        ? `${assignment.repo_prefix}-${assignment.solution_github_user}` : null,
      status: assignment.status,
      asAdmin,
      writable,
      // Saves (and activity) also land briefly after a timed attempt ends.
      acceptsSaves: writable || (!asAdmin && open && !!timing && acceptsSaves(timing.attempt, this._now())),
      timing,
      prUrl: acceptance.pr_url ?? null,
      repoUrl: acceptance.repo_url,
      dir: join(this._workspacesDir, String(assignmentId), githubUser),
      key: `${assignmentId}/${githubUser}`,
    };
  }

  // A timed assignment's state for this student, or null when it isn't timed:
  // { assignment, attempt, override, phase, gated, info } - info is what the
  // workspace shows (times as ISO, remainingMs on the server's clock).
  _timing(assignment, githubUser, { asAdmin }) {
    if (!isTimed(assignment) || !this._attempts) return null;
    const key = { assignment_id: assignment.id, github_user: githubUser };
    const attempt = this._attempts.get(key);
    const override = this._attempts.override(key);
    const now = this._now();
    const phase = attemptPhase(assignment, attempt, override, now);
    return {
      assignment, attempt, override, phase,
      gated: !asAdmin && !attempt,
      info: {
        phase,
        opensAt: assignment.opens_at,
        closesAt: new Date(effectiveClose(assignment, override)).toISOString(),
        limitMinutes: effectiveLimitMinutes(assignment, override),
        startedAt: attempt?.started_at ?? null,
        endsAt: attempt?.ends_at ?? null,
        remainingMs: attempt && !attempt.submitted_at ? Math.max(0, Date.parse(attempt.ends_at) - now) : null,
        submittedAt: attempt?.submitted_at ?? null,
        submitSha: attempt?.submit_sha ?? null,
        // Until the sweep submits, the student's work isn't committed yet.
        submitting: !!attempt && !attempt.submitted_at && phase === 'ended',
      },
    };
  }

  _requireCloned(ws) {
    if (!existsSync(join(ws.dir, '.git'))) throw new HttpError(404, 'workspace not cloned');
  }

  _requireWritable(ws) {
    if (ws.writable) return;
    if (ws.timing && ws.timing.phase !== 'in_progress') throw new HttpError(403, 'your time for this assignment is up');
    throw new HttpError(403, 'this assignment is locked');
  }

  async _git(ws, args) {
    try {
      const { stdout } = await runGit(args, { cwd: ws.dir, timeout: GIT_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 });
      return stdout;
    } catch (err) {
      throw new HttpError(500, this._mask((err.stderr || err.message).trim()));
    }
  }

  async _editableSet(ws) {
    const files = await this._editableFiles(ws.user, ws.courseId, ws.assignmentId);
    return new Set(files.map(normalizeRepoPath).filter(Boolean));
  }

  async _requireEditable(ws, relPath) {
    const normalized = normalizeRepoPath(relPath);
    if (!normalized || !(await this._editableSet(ws)).has(normalized)) {
      throw new HttpError(403, 'this file is not editable');
    }
    return normalized;
  }

  async _branch(ws) {
    return (await this._git(ws, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  }

  async _changes(ws) {
    return parseStatus(await this._git(ws, ['status', '--porcelain', '-z', '--untracked-files=all']));
  }

  // Defense in depth: only graded files may change, whatever wrote to disk.
  async _restoreNonEditable(ws, editable) {
    for (const { code, path } of await this._changes(ws)) {
      if (editable.has(path)) continue;
      if (code === '??') {
        unlinkSync(resolveRepoPath(ws.dir, path));
      } else {
        await this._git(ws, ['restore', '--source=HEAD', '--staged', '--worktree', '--', path]);
      }
    }
  }

  async _status(req, res, ws) {
    const editableFiles = [...await this._editableSet(ws)];
    const base = {
      repo: ws.repo, repoUrl: ws.repoUrl, assignmentStatus: ws.status, writable: ws.writable && editableFiles.length > 0,
      locked: !ws.writable && !ws.asAdmin, asAdmin: ws.asAdmin, githubUser: ws.githubUser,
      editableFiles, solutionAvailable: !!ws.solutionRepo,
      timed: ws.timing?.info ?? null,
    };
    if (!existsSync(join(ws.dir, '.git'))) return this._json(res, 200, { ...base, cloned: false });

    const info = await this._lock(ws.key, async () => {
      const branch = await this._branch(ws);
      let behind = null;
      try {
        await this._git(ws, ['fetch', '--quiet', this._remoteUrl(ws.org, ws.repo, { auth: true }), branch]);
        behind = parseInt(await this._git(ws, ['rev-list', '--count', 'HEAD..FETCH_HEAD']), 10);
      } catch {
        // Offline or GitHub hiccup: still show the local state.
      }
      return {
        branch,
        headSha: (await this._git(ws, ['rev-parse', 'HEAD'])).trim(),
        behind,
        changes: await this._changes(ws),
      };
    });
    const latest = this._store.getLatestTestRun({ assignment_id: ws.assignmentId, github_user: ws.githubUser });
    this._json(res, 200, {
      ...base,
      cloned: true,
      ...info,
      workspace: this._store.getWorkspace({ assignment_id: ws.assignmentId, github_user: ws.githubUser }),
      latestTest: latest && { ran_at: latest.ran_at, passed: latest.passed, total: latest.total },
      mainClasses: this._runMain ? this._mainClasses(ws) : [],
    });
  }

  async _clone(req, res, ws) {
    const reset = new URL(req.url, 'http://localhost').searchParams.get('reset') === 'true';
    await this._cloneInto(ws, { reset });
    this._json(res, 200, { cloned: true });
  }

  async _cloneInto(ws, { reset = false } = {}) {
    await this._lock(ws.key, async () => {
      if (existsSync(ws.dir)) {
        if (!reset) throw new HttpError(409, 'already cloned');
        if (ws.asAdmin) throw new HttpError(403, 'only the student can reset their workspace');
        rmSync(ws.dir, { recursive: true, force: true });
      }
      mkdirSync(dirname(ws.dir), { recursive: true });
      try {
        await runGit(['clone', '--quiet', this._remoteUrl(ws.org, ws.repo, { auth: true }), ws.dir], { timeout: GIT_TIMEOUT_MS });
      } catch (err) {
        rmSync(ws.dir, { recursive: true, force: true });
        throw new HttpError(502, this._mask((err.stderr || err.message).trim()));
      }
      // Keep the token out of .git/config; it is passed per fetch/push instead.
      await this._git(ws, ['remote', 'set-url', 'origin', this._remoteUrl(ws.org, ws.repo, { auth: false })]);
      this._store.recordClone({ assignment_id: ws.assignmentId, github_user: ws.githubUser });
    });
  }

  // Starts the student's timed attempt (once; again is a no-op), cloning
  // first so a failed clone costs no time.
  async _start(req, res, ws) {
    if (!ws.timing) throw new HttpError(400, 'this assignment is not timed');
    if (ws.asAdmin) throw new HttpError(403, 'only the student can start their attempt');
    const { phase, assignment, override } = ws.timing;
    if (phase === 'not_open') throw new HttpError(403, 'this assignment has not opened yet', { phase });
    if (phase === 'closed') throw new HttpError(403, 'this assignment has closed', { phase });
    if (!ws.timing.attempt) {
      if (!existsSync(join(ws.dir, '.git'))) await this._cloneInto(ws);
      const now = this._now();
      this._attempts.start({
        assignment_id: ws.assignmentId, github_user: ws.githubUser,
        started_at: new Date(now).toISOString(),
        ends_at: new Date(computeEndsAt(assignment, override, now)).toISOString(),
      });
    }
    const fresh = this._workspaceFor(ws.assignmentId, ws.githubUser);
    this._json(res, 200, { started: true, timed: fresh.timing.info });
  }

  // Ends the student's attempt now, committing their saved work.
  async _submit(req, res, ws) {
    if (!ws.timing) throw new HttpError(400, 'this assignment is not timed');
    if (ws.asAdmin) throw new HttpError(403, 'only the student can submit');
    if (ws.timing.phase !== 'in_progress') throw new HttpError(409, 'this attempt has already ended');
    await this._submitAttempt(ws, 'Submit');
    const fresh = this._workspaceFor(ws.assignmentId, ws.githubUser);
    this._json(res, 200, { submitted: true, timed: fresh.timing.info });
  }

  // Commits and pushes the saved editable files, marks the attempt submitted
  // and gives the student read access to their repo. Throws on failure.
  async _submitAttempt(ws, message) {
    let sha = null;
    if (existsSync(join(ws.dir, '.git'))) {
      const editable = await this._editableSet(ws);
      const email = await this._authorEmail(ws.githubUser);
      const result = await this._lock(ws.key, () => this._commitAndPush(ws, { editable, email, message }));
      sha = result.sha;
      if (result.committed) this._store.recordCommit({ assignment_id: ws.assignmentId, github_user: ws.githubUser, sha });
    }
    this._attempts.submit({
      assignment_id: ws.assignmentId, github_user: ws.githubUser,
      submitted_at: new Date(this._now()).toISOString(), submit_sha: sha,
    });
    try {
      await this._onAttemptEnded?.(ws.assignmentId, ws.githubUser);
    } catch (err) {
      // The submission stands; resend-invites can grant access later.
      console.error(`[attempts] ${ws.key}: granting repo access: ${this._mask(err.message)}`);
    }
  }

  // Submits every attempt whose time (and grace) is up. For a timer.
  async submitDueAttempts() {
    if (!this._attempts) return [];
    const before = new Date(this._now() - SUBMIT_GRACE_MS).toISOString();
    const results = [];
    for (const a of this._attempts.listDue({ before, maxTries: MAX_SUBMIT_TRIES })) {
      try {
        await this._submitAttempt(this._workspaceFor(a.assignment_id, a.github_user), 'Auto-submit at time limit');
        results.push({ assignment_id: a.assignment_id, github_user: a.github_user });
      } catch (err) {
        const error = this._mask(err.message);
        this._attempts.fail({ assignment_id: a.assignment_id, github_user: a.github_user, error });
        results.push({ assignment_id: a.assignment_id, github_user: a.github_user, error });
      }
    }
    return results;
  }

  async _pull(req, res, ws) {
    this._requireCloned(ws);
    this._requireWritable(ws);
    await this._lock(ws.key, () => this._pullRebase(ws));
    this._json(res, 200, { pulled: true });
  }

  // Rebases local commits onto the remote and keeps uncommitted edits. Not
  // --autostash: it exits 0 when re-applying the stash conflicts, leaving
  // conflict markers in the student's files. On any conflict the workspace is
  // put back exactly as it was and a 409 lists the files.
  async _pullRebase(ws) {
    const branch = await this._branch(ws);
    const preHead = (await this._git(ws, ['rev-parse', 'HEAD'])).trim();
    const stashed = (await this._changes(ws)).length > 0;
    if (stashed) await this._git(ws, ['stash', 'push', '--quiet', '--include-untracked']);

    try {
      await runGit(['pull', '--quiet', '--rebase', this._remoteUrl(ws.org, ws.repo, { auth: true }), branch], { cwd: ws.dir, timeout: GIT_TIMEOUT_MS });
    } catch (err) {
      const conflicts = await this._conflicts(ws);
      const rebasing = existsSync(join(ws.dir, '.git', 'rebase-merge')) || existsSync(join(ws.dir, '.git', 'rebase-apply'));
      if (rebasing) await this._git(ws, ['rebase', '--abort']).catch(() => {});
      if (stashed) await this._git(ws, ['stash', 'pop', '--quiet']);
      if (conflicts.length > 0 || rebasing) {
        throw new HttpError(409, 'Your changes conflict with newer commits on GitHub', { conflicts });
      }
      throw new HttpError(502, this._mask((err.stderr || err.message).trim()));
    }

    if (stashed) {
      try {
        await runGit(['stash', 'pop', '--quiet'], { cwd: ws.dir, timeout: GIT_TIMEOUT_MS });
      } catch {
        const conflicts = await this._conflicts(ws);
        await this._git(ws, ['reset', '--hard', '--quiet', preHead]);
        await this._git(ws, ['stash', 'pop', '--quiet']);
        throw new HttpError(409, 'Your unsaved changes conflict with newer commits on GitHub', { conflicts });
      }
    }
  }

  async _conflicts(ws) {
    return (await this._git(ws, ['diff', '--name-only', '--diff-filter=U']).catch(() => ''))
      .split('\n').filter(Boolean);
  }

  async _tree(req, res, ws) {
    this._requireCloned(ws);
    this._json(res, 200, { tree: buildTree(ws.dir) });
  }

  async _file(req, res, ws) {
    this._requireCloned(ws);
    const relPath = new URL(req.url, 'http://localhost').searchParams.get('path') ?? '';
    const normalized = normalizeRepoPath(relPath);
    const editable = !!normalized && ws.writable && (await this._editableSet(ws)).has(normalized);
    this._json(res, 200, { ...readRepoFile(ws.dir, relPath), editable });
  }

  async _saveFile(req, res, ws) {
    this._requireCloned(ws);
    if (!ws.acceptsSaves) this._requireWritable(ws);
    const relPath = new URL(req.url, 'http://localhost').searchParams.get('path') ?? '';
    const normalized = await this._requireEditable(ws, relPath);
    const body = await readJson(req);
    await this._lock(ws.key, async () => {
      const before = this._readText(ws, normalized);
      writeRepoFile(ws.dir, normalized, body.content);
      // What actually changed, against what the workspace reported typing
      // (see activityFlags.mjs). Unchanged saves use nothing up.
      if (typeof body.content === 'string' && before !== body.content) {
        const { added, removed } = saveDiff(before ?? '', body.content);
        this._store.recordSave({ assignment_id: ws.assignmentId, github_user: ws.githubUser, file_path: normalized, added_chars: added, removed_chars: removed });
      }
    });
    this._json(res, 200, { saved: true });
  }

  // A file's current text, or null when it is missing, binary or too big.
  _readText(ws, relPath) {
    try {
      const data = readRepoFile(ws.dir, relPath);
      return typeof data.content === 'string' ? data.content : null;
    } catch {
      return null;
    }
  }

  // Edit activity from the student's own writable workspace. Anything else
  // (an admin's view, a locked assignment) is accepted and dropped, so a
  // late report never shows the student an error.
  async _activity(req, res, ws) {
    const body = await readJson(req);
    if (ws.asAdmin || !ws.acceptsSaves) return this._json(res, 200, { recorded: 0 });
    const rows = parseActivityRows(body, { editable: await this._editableSet(ws) });
    if (rows.length) this._store.addActivity({ assignment_id: ws.assignmentId, github_user: ws.githubUser, rows });
    this._json(res, 200, { recorded: rows.length });
  }

  async _discard(req, res, ws) {
    this._requireCloned(ws);
    this._requireWritable(ws);
    const relPath = new URL(req.url, 'http://localhost').searchParams.get('path') ?? '';
    const normalized = await this._requireEditable(ws, relPath);
    await this._lock(ws.key, () => this._git(ws, ['restore', '--source=HEAD', '--staged', '--worktree', '--', normalized]));
    this._json(res, 200, { discarded: true });
  }

  _mainClasses(ws) {
    return this._findMainClasses(ws.dir).map(({ path, className, language }) => ({ path, className, language }));
  }

  // Copies the workspace (without .git) to a fresh scratch directory under
  // the lock, so saves aren't blocked while code runs, after reverting stray
  // changes to non-editable files.
  async _snapshot(ws) {
    const editable = await this._editableSet(ws);
    const scratch = join(tmpdir(), `hw_ws_${Date.now()}_${randomBytes(4).toString('hex')}`);
    const info = await this._lock(ws.key, async () => {
      if (ws.writable) await this._restoreNonEditable(ws, editable);
      await mkdir(scratch, { recursive: true });
      await cp(ws.dir, scratch, { recursive: true, filter: src => src.split(sep).pop() !== '.git' });
      return {
        headSha: (await this._git(ws, ['rev-parse', 'HEAD'])).trim(),
        dirty: (await this._changes(ws)).length > 0,
      };
    });
    return { scratch, ...info };
  }

  // Runs one of the workspace's main classes with the given args and stdin.
  // Nothing is stored, so admins may run too.
  async _runProgram(req, res, ws) {
    if (!this._runMain) throw new HttpError(501, 'running programs is not available');
    this._requireCloned(ws);
    const body = await readJson(req);
    const relPath = normalizeRepoPath(typeof body.path === 'string' ? body.path : '');
    const args = body.args ?? [];
    const stdin = body.stdin ?? '';
    if (!relPath || !this._mainClasses(ws).some(m => m.path === relPath)) {
      throw new HttpError(400, `${body.path ?? 'that file'} has no main method to run`);
    }
    const inputError = checkRunInput({ args, stdin });
    if (inputError) throw new HttpError(400, inputError);
    let scratch;
    try {
      ({ scratch } = await this._snapshot(ws));
      const result = await this._testSlot(() => this._runMain(scratch, {
        org: ws.org, templateRepo: ws.templateRepo, path: relPath, args, stdin,
      }));
      if (result.inputError) throw new HttpError(400, result.stderr);
      const { stdout, stderr, exitCode, compileFailed, className } = result;
      this._json(res, 200, { stdout, stderr, exitCode, compileFailed, className, timedOut: exitCode === 124 });
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  }

  async _runTestsHandler(req, res, ws) {
    this._requireCloned(ws);
    let scratch;
    try {
      let headSha, dirty;
      ({ scratch, headSha, dirty } = await this._snapshot(ws));
      const results = await this._testSlot(() => this._runTests(scratch, { org: ws.org, templateRepo: ws.templateRepo }));
      const key = { assignment_id: ws.assignmentId, github_user: ws.githubUser };
      const previous = this._store.getLatestTestRun(key);
      const delta = testDelta(previous?.results ?? null, results);
      // An admin's run mustn't move the student's "since last run" baseline.
      if (!ws.asAdmin) this._store.addTestRun({ ...key, head_sha: headSha, dirty, ...summarize(results), results });
      this._json(res, 200, { results, delta, headSha, dirty });
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  }

  // One read-only clone of the solution repo per assignment, shared by every
  // student. Its directory starts with '.', which no GitHub login can.
  async _solutionFile(req, res, ws) {
    if (!ws.solutionRepo) throw new HttpError(403, 'the solution is not available');
    const relPath = new URL(req.url, 'http://localhost').searchParams.get('path') ?? '';
    const dir = join(this._workspacesDir, String(ws.assignmentId), '.solution');
    await this._lock(`${ws.assignmentId}/.solution`, async () => {
      const fetchedAt = this._solutionFetchedAt.get(ws.assignmentId) ?? 0;
      if (existsSync(join(dir, '.git')) && Date.now() - fetchedAt < SOLUTION_REFRESH_MS) return;
      const url = this._remoteUrl(ws.org, ws.solutionRepo, { auth: true });
      try {
        if (existsSync(join(dir, '.git'))) {
          await runGit(['fetch', '--quiet', url, 'HEAD'], { cwd: dir, timeout: GIT_TIMEOUT_MS });
          await runGit(['reset', '--quiet', '--hard', 'FETCH_HEAD'], { cwd: dir, timeout: GIT_TIMEOUT_MS });
        } else {
          rmSync(dir, { recursive: true, force: true });
          mkdirSync(dirname(dir), { recursive: true });
          await runGit(['clone', '--quiet', '--depth', '1', url, dir], { timeout: GIT_TIMEOUT_MS });
          await runGit(['remote', 'set-url', 'origin', this._remoteUrl(ws.org, ws.solutionRepo, { auth: false })], { cwd: dir });
        }
      } catch (err) {
        if (!existsSync(join(dir, '.git'))) throw new HttpError(502, this._mask((err.stderr || err.message).trim()));
        // Serve the copy we have if GitHub is unreachable.
      }
      this._solutionFetchedAt.set(ws.assignmentId, Date.now());
    });
    try {
      this._json(res, 200, readRepoFile(dir, relPath));
    } catch (err) {
      if (err.code === 'ENOENT') return this._json(res, 200, { missing: true });
      throw err;
    }
  }

  // Grader feedback as posted to the student's Feedback PR on GitHub, so only
  // what graders actually published is shown (never unposted drafts in grade).
  async _feedback(req, res, ws) {
    if (!this._listFeedback) return this._json(res, 200, { reviews: [], comments: [], prUrl: ws.prUrl });
    const refresh = new URL(req.url, 'http://localhost').searchParams.get('refresh') === 'true';
    const hit = this._feedbackCache.get(ws.key);
    let data = !refresh && hit && hit.expires > Date.now() ? hit.data : null;
    if (!data) {
      data = await this._listFeedback(ws.org, ws.repo, ws.prUrl);
      this._feedbackCache.set(ws.key, { data, expires: Date.now() + FEEDBACK_TTL_MS });
    }
    this._json(res, 200, { ...data, prUrl: ws.prUrl });
  }

  // The latest commits, newest first, to compare the workspace against.
  async _commits(req, res, ws) {
    this._requireCloned(ws);
    const out = await this._git(ws, ['log', `-n${MAX_COMMITS}`, '--format=%H%x1f%an%x1f%cI%x1f%s']);
    const commits = out.split('\n').filter(Boolean).map(line => {
      const [sha, author, date, subject] = line.split('\x1f');
      return { sha, author, date, subject };
    });
    this._json(res, 200, { commits });
  }

  // ?base= as a full commit sha in this workspace's history, else an HttpError.
  async _baseCommit(ws, url) {
    const base = url.searchParams.get('base') ?? '';
    if (!COMMIT_SHA.test(base)) throw new HttpError(400, 'base must be a commit sha');
    try {
      await runGit(['cat-file', '-e', `${base}^{commit}`], { cwd: ws.dir, timeout: GIT_TIMEOUT_MS });
    } catch {
      throw new HttpError(404, 'no such commit');
    }
    return base;
  }

  // Paths whose working-tree content differs from the base commit, untracked
  // files included. Paths deleted since the base are listed too.
  async _diff(req, res, ws) {
    this._requireCloned(ws);
    const base = await this._baseCommit(ws, new URL(req.url, 'http://localhost'));
    const files = await this._lock(ws.key, async () => {
      const tracked = await this._git(ws, ['diff', '--name-only', '-z', '--no-renames', base, '--']);
      const untracked = await this._git(ws, ['ls-files', '--others', '--exclude-standard', '-z']);
      return [...new Set([...tracked.split('\0'), ...untracked.split('\0')].filter(Boolean))].sort();
    });
    this._json(res, 200, { base, files });
  }

  // A file as it was at the base commit: { content } | { missing } | { binary } | { tooBig }.
  async _baseFile(req, res, ws) {
    this._requireCloned(ws);
    const url = new URL(req.url, 'http://localhost');
    const base = await this._baseCommit(ws, url);
    const relPath = normalizeRepoPath(url.searchParams.get('path') ?? '');
    if (!relPath) throw new HttpError(403, 'forbidden');
    const object = `${base}:${relPath}`;
    let size;
    try {
      const { stdout } = await runGit(['cat-file', '-s', object], { cwd: ws.dir, timeout: GIT_TIMEOUT_MS });
      size = parseInt(stdout, 10);
    } catch {
      return this._json(res, 200, { missing: true });
    }
    if (size > MAX_FILE_BYTES) return this._json(res, 200, { tooBig: true });
    const { stdout: buf } = await runGit(['cat-file', 'blob', object], { cwd: ws.dir, timeout: GIT_TIMEOUT_MS, encoding: 'buffer', maxBuffer: MAX_FILE_BYTES + 1 });
    if (buf.subarray(0, 8000).includes(0)) return this._json(res, 200, { binary: true });
    this._json(res, 200, { content: buf.toString('utf8') });
  }

  async _listTests(req, res, ws) {
    const key = { assignment_id: ws.assignmentId, github_user: ws.githubUser };
    this._json(res, 200, { latest: this._store.getLatestTestRun(key), history: this._store.listTestRuns(key) });
  }

  async _commit(req, res, ws) {
    this._requireCloned(ws);
    this._requireWritable(ws);
    const body = await readJson(req);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) throw new HttpError(400, 'commit message is required');
    const editable = await this._editableSet(ws);
    const email = await this._authorEmail(ws.githubUser);

    const { sha } = await this._lock(ws.key, () => this._commitAndPush(ws, { editable, email, message, requireChanges: true }));
    this._store.recordCommit({ assignment_id: ws.assignmentId, github_user: ws.githubUser, sha });
    this._json(res, 200, { committed: true, sha });
  }
}

// Under the workspace lock: commits the changed editable files as the student
// and pushes. With nothing changed it still pushes, since an earlier commit
// may not have reached GitHub (e.g. a failed auto-submit being retried), and
// returns committed: false; with requireChanges it's a 400 instead.
WorkspaceHandler.prototype._commitAndPush = async function (ws, { editable, email, message, requireChanges = false }) {
  await this._restoreNonEditable(ws, editable);
  const changed = (await this._changes(ws)).map(c => c.path).filter(p => editable.has(p));
  if (changed.length === 0 && requireChanges) throw new HttpError(400, 'nothing to commit');
  if (changed.length > 0) {
    await this._git(ws, ['add', '--', ...changed]);
    await this._git(ws, [
      '-c', `user.name=${ws.githubUser}`, '-c', `user.email=${email}`,
      'commit', '--quiet', '-m', message,
    ]);
  }
  await this._pullRebase(ws);
  const branch = await this._branch(ws);
  await this._git(ws, ['push', '--quiet', this._remoteUrl(ws.org, ws.repo, { auth: true }), `HEAD:${branch}`]);
  return { sha: (await this._git(ws, ['rev-parse', 'HEAD'])).trim(), committed: changed.length > 0 };
};

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new HttpError(413, 'request too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
}
