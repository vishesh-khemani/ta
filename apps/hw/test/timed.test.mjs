import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  attemptPhase, computeEndsAt, effectiveClose, effectiveLimitMinutes, acceptsSaves, SUBMIT_GRACE_MS,
} from '../server/attemptTiming.mjs';
import { makeCourseStore } from '../server/store/courseStore.mjs';
import { CourseHandler } from '../server/handlers/api/courseHandler.mjs';

const A = { opens_at: '2027-01-10T09:00:00.000Z', closes_at: '2027-01-10T12:00:00.000Z', time_limit_minutes: 60 };
const at = iso => Date.parse(iso);
const iso = ms => new Date(ms).toISOString();

// attemptTiming

test('an attempt runs for the time limit, cut off at the close', () => {
  assert.equal(iso(computeEndsAt(A, null, at('2027-01-10T09:30:00Z'))), '2027-01-10T10:30:00.000Z');
  assert.equal(iso(computeEndsAt(A, null, at('2027-01-10T11:40:00Z'))), '2027-01-10T12:00:00.000Z');
});

test('extra time extends both the limit and the close; less time keeps the close', () => {
  const extra = { time_limit_minutes: 90 };
  assert.equal(effectiveLimitMinutes(A, extra), 90);
  assert.equal(iso(effectiveClose(A, extra)), '2027-01-10T12:30:00.000Z');
  assert.equal(iso(computeEndsAt(A, extra, at('2027-01-10T09:00:00Z'))), '2027-01-10T10:30:00.000Z');
  assert.equal(iso(computeEndsAt(A, extra, at('2027-01-10T11:50:00Z'))), '2027-01-10T12:30:00.000Z');
  const less = { time_limit_minutes: 30 };
  assert.equal(iso(effectiveClose(A, less)), A.closes_at);
  assert.equal(iso(computeEndsAt(A, less, at('2027-01-10T09:00:00Z'))), '2027-01-10T09:30:00.000Z');
});

test('phases follow the window and the attempt', () => {
  assert.equal(attemptPhase(A, null, null, at('2027-01-10T08:59:59Z')), 'not_open');
  assert.equal(attemptPhase(A, null, null, at('2027-01-10T09:00:00Z')), 'ready');
  assert.equal(attemptPhase(A, null, null, at('2027-01-10T12:00:00Z')), 'closed');
  assert.equal(attemptPhase(A, null, { time_limit_minutes: 90 }, at('2027-01-10T12:10:00Z')), 'ready');
  const attempt = { started_at: '2027-01-10T09:00:00.000Z', ends_at: '2027-01-10T10:00:00.000Z', submitted_at: null };
  assert.equal(attemptPhase(A, attempt, null, at('2027-01-10T09:59:59Z')), 'in_progress');
  assert.equal(attemptPhase(A, attempt, null, at('2027-01-10T10:00:00Z')), 'ended');
  assert.equal(attemptPhase(A, { ...attempt, submitted_at: '2027-01-10T09:10:00.000Z' }, null, at('2027-01-10T09:20:00Z')), 'ended');
});

test('saves are taken until the grace period after the end, unless submitted', () => {
  const attempt = { ends_at: '2027-01-10T10:00:00.000Z', submitted_at: null };
  assert.equal(acceptsSaves(attempt, at('2027-01-10T10:00:00Z') + SUBMIT_GRACE_MS - 1), true);
  assert.equal(acceptsSaves(attempt, at('2027-01-10T10:00:00Z') + SUBMIT_GRACE_MS), false);
  assert.equal(acceptsSaves({ ...attempt, submitted_at: '2027-01-10T09:30:00.000Z' }, at('2027-01-10T09:40:00Z')), false);
  assert.equal(acceptsSaves(null, at('2027-01-10T09:40:00Z')), false);
});

// courseStore attempts and overrides

function withStore(fn) {
  const dbPath = path.join(os.tmpdir(), `courses-test-${Math.random().toString(36).slice(2)}.db`);
  try {
    const store = makeCourseStore(dbPath);
    const course = store.createCourse({ github_org: 'org' });
    const a = store.createAssignment({ course_id: course.id, template_repo: 'hw1', repo_prefix: 'hw1' });
    fn(store, a, course);
  } finally {
    for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(dbPath + suffix); } catch {} }
  }
}

test('courseStore: an attempt starts once, matched case-insensitively', () => withStore((store, a) => {
  const first = store.startAttempt({ assignment_id: a.id, github_user: 'Alice', started_at: '2027-01-10T09:00:00.000Z', ends_at: '2027-01-10T10:00:00.000Z' });
  const again = store.startAttempt({ assignment_id: a.id, github_user: 'alice', started_at: '2027-01-10T09:30:00.000Z', ends_at: '2027-01-10T10:30:00.000Z' });
  assert.equal(again.started_at, first.started_at);
  assert.equal(store.listAttempts(a.id).length, 1);
}));

test('courseStore: due attempts, failures, submit and moving the end', () => withStore((store, a) => {
  const key = { assignment_id: a.id, github_user: 'alice' };
  store.startAttempt({ ...key, started_at: '2027-01-10T09:00:00.000Z', ends_at: '2027-01-10T10:00:00.000Z' });
  assert.deepEqual(store.listDueAttempts({ before: '2027-01-10T09:59:59.000Z', maxTries: 3 }), []);
  assert.equal(store.listDueAttempts({ before: '2027-01-10T10:00:00.000Z', maxTries: 3 }).length, 1);
  for (let i = 0; i < 3; i++) store.failAttemptSubmit({ ...key, error: 'push failed' });
  assert.deepEqual(store.listDueAttempts({ before: '2027-01-10T11:00:00.000Z', maxTries: 3 }), [], 'gave up');
  assert.equal(store.getAttempt(key).submit_error, 'push failed');
  assert.equal(store.setAttemptEndsAt({ ...key, ends_at: '2027-01-10T10:30:00.000Z' }).ends_at, '2027-01-10T10:30:00.000Z');
  assert.equal(store.submitAttempt({ ...key, submitted_at: '2027-01-10T10:31:00.000Z', submit_sha: 'abc' }), true);
  assert.equal(store.submitAttempt({ ...key, submitted_at: '2027-01-10T10:32:00.000Z', submit_sha: 'def' }), false, 'only once');
  assert.equal(store.getAttempt(key).submit_error, null);
  assert.equal(store.setAttemptEndsAt({ ...key, ends_at: '2027-01-10T11:00:00.000Z' }).ends_at, '2027-01-10T10:30:00.000Z', 'a submitted attempt keeps its end');
}));

test('courseStore: overrides set, replace and clear; deleting the assignment or course removes them', () => withStore((store, a, course) => {
  const key = { assignment_id: a.id, github_user: 'bob' };
  store.setTimeOverride({ ...key, time_limit_minutes: 90 });
  assert.equal(store.setTimeOverride({ ...key, github_user: 'Bob', time_limit_minutes: 120 }).time_limit_minutes, 120);
  assert.equal(store.listTimeOverrides(a.id).length, 1);
  store.deleteTimeOverride(key);
  assert.equal(store.getTimeOverride(key), null);
  store.setTimeOverride({ ...key, time_limit_minutes: 90 });
  store.startAttempt({ ...key, started_at: '2027-01-10T09:00:00.000Z', ends_at: '2027-01-10T10:00:00.000Z' });
  store.deleteCourse(course.id);
  assert.equal(store.getAttempt(key), null);
  assert.equal(store.getTimeOverride(key), null);
}));

// courseHandler: overrides and access after an attempt

function handlerWith({ attempt = null, githubClient = null } = {}) {
  const row = { id: 5, course_id: 1, status: 'PUBLISHED', repo_prefix: 'hw1', ...A };
  const state = { override: null, attempt, endsAt: [] };
  const noop = () => {};
  const handler = new CourseHandler({
    adminUsernames: new Set(['admin']),
    getCourse: () => null, createCourse: noop, listCourses: () => [], updateCourse: noop, deleteCourse: noop,
    setCourseName: noop, addCoursePerson: noop, removeCoursePerson: noop, getCoursePeople: () => [],
    listAssignments: () => [], createAssignment: noop, getAssignment: id => (id === 5 ? { ...row } : null),
    updateAssignment: noop, deleteAssignment: noop, getAssignmentPeople: () => [], listStudentAssignments: () => [],
    acceptAssignment: noop, deleteAcceptance: noop,
    getAcceptance: ({ github_user }) => ({ repo_url: `https://github.com/org/hw1-${github_user}` }),
    setAcceptanceUrls: noop, getAssignmentWithCourse: () => ({ ...row, solution_github_user: null }), setCourseCollaborators: noop,
    githubClient,
    isAttemptEnded: () => !!state.attempt?.submitted_at,
    getAttempt: () => state.attempt,
    setAttemptEndsAt: ({ ends_at }) => { state.endsAt.push(ends_at); state.attempt = { ...state.attempt, ends_at }; return state.attempt; },
    listAttempts: () => (state.attempt ? [state.attempt] : []),
    listTimeOverrides: () => (state.override ? [state.override] : []),
    getTimeOverride: () => state.override,
    setTimeOverride: o => { state.override = o; return o; },
    deleteTimeOverride: () => { state.override = null; },
  });
  return { handler, state };
}

async function send(fn, { method = 'PUT', url, body, user = 'admin' }) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = { method, url, user: { github_username: user }, async *[Symbol.asyncIterator]() { yield* chunks; } };
  const res = { writeHead(s) { this.status = s; }, end(b) { this.body = b ? JSON.parse(b) : undefined; } };
  await fn(req, res);
  return res;
}

test('overrides: admin only, validated, and they move a running attempt\'s end', async () => {
  const { handler, state } = handlerWith({ attempt: { github_user: 'alice', started_at: '2027-01-10T09:00:00.000Z', ends_at: '2027-01-10T10:00:00.000Z', submitted_at: null } });
  const url = '/api/assignments/5/overrides/alice';
  assert.equal((await send(handler.timeOverride(), { url, body: { time_limit_minutes: 90 }, user: 'alice' })).status, 403);
  assert.equal((await send(handler.timeOverride(), { url, body: { time_limit_minutes: 0 } })).status, 400);
  assert.equal((await send(handler.timeOverride(), { url: '/api/assignments/5/overrides/-bad-', body: { time_limit_minutes: 90 } })).status, 400);
  let res = await send(handler.timeOverride(), { url, body: { time_limit_minutes: 90 } });
  assert.equal(res.status, 200);
  assert.equal(res.body.attempt.ends_at, '2027-01-10T10:30:00.000Z');
  res = await send(handler.timeOverride(), { url, method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(state.override, null);
  assert.equal(res.body.attempt.ends_at, '2027-01-10T10:00:00.000Z');
  res = await send(handler.listAttemptsRoute(), { method: 'GET', url: '/api/assignments/5/attempts' });
  assert.equal(res.body.attempts.length, 1);
});

test('overrides: a submitted attempt keeps its end', async () => {
  const { handler, state } = handlerWith({ attempt: { github_user: 'alice', started_at: '2027-01-10T09:00:00.000Z', ends_at: '2027-01-10T10:00:00.000Z', submitted_at: '2027-01-10T09:50:00.000Z' } });
  await send(handler.timeOverride(), { url: '/api/assignments/5/overrides/alice', body: { time_limit_minutes: 90 } });
  assert.deepEqual(state.endsAt, []);
});

test('grantAccessAfterAttempt adds the student read-only once their attempt is submitted', async () => {
  const calls = [];
  const githubClient = { addCollaborator: async (owner, repo, user, perm) => { calls.push([owner, repo, user, perm]); } };
  const { handler, state } = handlerWith({ githubClient, attempt: { github_user: 'alice', submitted_at: null } });
  await handler.grantAccessAfterAttempt(5, 'alice');
  assert.deepEqual(calls, [], 'not yet');
  state.attempt.submitted_at = '2027-01-10T10:00:00.000Z';
  await handler.grantAccessAfterAttempt(5, 'alice');
  assert.deepEqual(calls, [['org', 'hw1-alice', 'alice', 'pull']]);
});
