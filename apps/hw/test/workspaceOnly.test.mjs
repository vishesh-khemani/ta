import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CourseHandler } from '../server/handlers/api/courseHandler.mjs';
import { studentRepoPermission } from '../server/repoPermission.mjs';
import { parseAssignmentSettings } from '../server/assignmentSettings.mjs';
import { makeCourseStore } from '../server/store/courseStore.mjs';
import { setupRepo } from '../server/setupRepo.mjs';

const ADMIN = 'admin-user';

// studentRepoPermission

test('studentRepoPermission: an open assignment gives push, workspace-only gives pull', () => {
  for (const status of ['PUBLISHED', 'PREVIEW']) {
    assert.equal(studentRepoPermission({ status }, 'alice'), 'push');
    assert.equal(studentRepoPermission({ status, workspace_only: 1 }, 'alice'), 'pull');
  }
});

test('studentRepoPermission: closed statuses are read-only whatever the settings', () => {
  for (const status of ['LOCKED', 'SOLUTION', 'UNPUBLISHED']) {
    assert.equal(studentRepoPermission({ status }, 'alice'), 'pull');
    assert.equal(studentRepoPermission({ status, workspace_only: 1, time_limit_minutes: 60 }, 'alice'), 'pull');
  }
});

test('studentRepoPermission: the solution user always gets push, matched case-insensitively', () => {
  for (const status of ['PUBLISHED', 'LOCKED']) {
    assert.equal(studentRepoPermission({ status, workspace_only: 1, time_limit_minutes: 60, solution_github_user: 'Sol' }, 'sol'), 'push');
  }
});

test('studentRepoPermission: a timed assignment gives no access until the attempt ends, then pull', () => {
  const a = { status: 'PUBLISHED', time_limit_minutes: 60 };
  assert.equal(studentRepoPermission(a, 'alice'), 'none');
  assert.equal(studentRepoPermission(a, 'alice', { attemptEnded: true }), 'pull');
});

// parseAssignmentSettings

test('parseAssignmentSettings: keeps only the keys given and normalizes dates to ISO UTC', () => {
  assert.deepEqual(parseAssignmentSettings({ workspace_only: true }, {}), { settings: { workspace_only: true } });
  const { settings } = parseAssignmentSettings({
    opens_at: '2027-01-10T09:00:00-08:00', closes_at: '2027-01-10T12:00:00-08:00', time_limit_minutes: 90,
  }, {});
  assert.deepEqual(settings, { opens_at: '2027-01-10T17:00:00.000Z', closes_at: '2027-01-10T20:00:00.000Z', time_limit_minutes: 90 });
});

test('parseAssignmentSettings: rejects bad values', () => {
  const cases = [
    [{ workspace_only: 'yes' }, /workspace_only/],
    [{ time_limit_minutes: 0, opens_at: '2027-01-10T09:00Z', closes_at: '2027-01-10T10:00Z' }, /time_limit_minutes/],
    [{ time_limit_minutes: 1.5, opens_at: '2027-01-10T09:00Z', closes_at: '2027-01-10T10:00Z' }, /time_limit_minutes/],
    [{ time_limit_minutes: 60 }, /open and a close/],
    [{ opens_at: '2027-01-10T09:00Z', closes_at: '2027-01-10T10:00Z' }, /need a time limit/],
    [{ opens_at: 'soon', closes_at: '2027-01-10T10:00Z', time_limit_minutes: 60 }, /opens_at/],
    [{ opens_at: '2027-01-10T10:00Z', closes_at: '2027-01-10T09:00Z', time_limit_minutes: 60 }, /after the open/],
    [[], /invalid_body/],
  ];
  for (const [body, pattern] of cases) assert.match(parseAssignmentSettings(body, {}).error ?? '', pattern, JSON.stringify(body));
});

test('parseAssignmentSettings: checks the merged result, so clearing all timing fields at once works', () => {
  const timed = { opens_at: '2027-01-10T09:00:00.000Z', closes_at: '2027-01-10T10:00:00.000Z', time_limit_minutes: 30 };
  assert.match(parseAssignmentSettings({ time_limit_minutes: null }, timed).error, /need a time limit/);
  assert.deepEqual(parseAssignmentSettings({ time_limit_minutes: null, opens_at: null, closes_at: '' }, timed).settings,
    { time_limit_minutes: null, opens_at: null, closes_at: null });
});

// courseStore.updateAssignmentSettings

test('courseStore updateAssignmentSettings: sets only the named settings', () => {
  const dbPath = path.join(os.tmpdir(), `courses-test-${Math.random().toString(36).slice(2)}.db`);
  try {
    const store = makeCourseStore(dbPath);
    const course = store.createCourse({ github_org: 'org' });
    const a = store.createAssignment({ course_id: course.id, template_repo: 'hw1', repo_prefix: 'hw1' });
    assert.equal(a.workspace_only, 0);
    assert.equal(a.time_limit_minutes, null);
    let updated = store.updateAssignmentSettings(a.id, { workspace_only: true });
    assert.equal(updated.workspace_only, 1);
    updated = store.updateAssignmentSettings(a.id, { time_limit_minutes: 45, opens_at: '2027-01-10T09:00:00.000Z', closes_at: '2027-01-10T10:00:00.000Z' });
    assert.equal(updated.workspace_only, 1);
    assert.equal(updated.time_limit_minutes, 45);
    assert.equal(updated.closes_at, '2027-01-10T10:00:00.000Z');
    assert.throws(() => store.updateAssignmentSettings(999, { workspace_only: true }), { code: 'NOT_FOUND' });
  } finally {
    for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(dbPath + suffix); } catch {} }
  }
});

// setupRepo

test('setupRepo: adds the student at the given permission, or not at all for none', async () => {
  for (const [permission, expected] of [['pull', [['alice', 'pull'], ['ta', 'push']]], ['none', [['ta', 'push']]]]) {
    const calls = [];
    await setupRepo(mockGithub({ addCollaborator: async (o, r, user, perm) => { calls.push([user, perm]); } }), {
      org: 'org', templateOwner: 'org', templateRepo: 'hw1', repoPrefix: 'hw1',
      collaborators: ['ta'], githubUser: 'alice', studentPermission: permission,
    });
    assert.deepEqual(calls, expected);
  }
});

// The settings endpoint and permission sync

function mockGithub(overrides = {}) {
  return {
    createRepoFromTemplate: async () => {},
    pollUntilReady: async () => ({ repoData: {}, defaultBranch: 'main', defaultBranchSha: 'abc' }),
    addCollaborator: async () => {},
    removeCollaborator: async () => {},
    getCollaboratorPermission: async () => 'write',
    listRepoInvitations: async () => [],
    deleteRepoInvitation: async () => {},
    getOrg: async () => ({ default_repository_permission: 'none' }),
    getOrgMembership: async () => null,
    inviteToOrg: async () => ({ state: 'pending' }),
    createRef: async () => {},
    getCommit: async () => ({ tree: { sha: 't' } }),
    createCommit: async () => ({ sha: 'c' }),
    updateRef: async () => {},
    createPullRequest: async () => ({ html_url: 'https://github.com/org/hw1-alice/pull/1' }),
    listPullRequests: async () => [],
    ...overrides,
  };
}

const PEOPLE = [
  { github_user: 'alice', role: 'Student', repo_url: 'https://github.com/org/hw1-alice' },
  { github_user: 'bob', role: 'Student', repo_url: 'https://github.com/org/hw1-bob' },
  { github_user: 'sol', role: 'Student', repo_url: 'https://github.com/org/hw1-sol' },
  { github_user: 'carol', role: 'Student', repo_url: null },
];

function makeHandler({ assignment, githubClient, people = PEOPLE, isAttemptEnded }) {
  const row = { id: 5, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'PUBLISHED', workspace_only: 0, opens_at: null, closes_at: null, time_limit_minutes: null, ...assignment };
  const noop = () => {};
  const handler = new CourseHandler({
    adminUsernames: new Set([ADMIN]),
    getCourse: () => ({ id: 1, github_org: 'org', collaborators: [] }),
    createCourse: noop, listCourses: () => [], updateCourse: noop, deleteCourse: noop, setCourseName: noop,
    addCoursePerson: noop, removeCoursePerson: noop, getCoursePeople: () => [],
    listCourseRolesForUser: () => [{ course_id: 1, role: 'Student' }],
    listAssignments: () => [row], createAssignment: noop,
    getAssignment: id => id === 5 ? { ...row } : null,
    updateAssignment: ({ status }) => { if (status) row.status = status; return { ...row }; },
    updateAssignmentSettings: (id, settings) => {
      for (const [k, v] of Object.entries(settings)) row[k] = k === 'workspace_only' ? (v ? 1 : 0) : v;
      return { ...row };
    },
    deleteAssignment: noop, getAssignmentPeople: () => people, listStudentAssignments: () => [],
    acceptAssignment: noop, deleteAcceptance: noop, getAcceptance: () => null, setAcceptanceUrls: noop,
    getAssignmentWithCourse: () => ({ ...row, github_org: 'org', solution_github_user: 'Sol', archived_at: null }),
    setCourseCollaborators: noop,
    githubClient,
    ...(isAttemptEnded && { isAttemptEnded }),
  });
  return { handler, row };
}

function req({ method = 'PUT', url = '/api/assignments/5/settings', body, username = ADMIN } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))];
  return {
    method, url, user: username ? { github_username: username } : null,
    async *[Symbol.asyncIterator]() { yield* chunks; },
  };
}

function res() {
  const out = {};
  return {
    res: { writeHead: code => { out.status = code; }, end: b => { out.body = b ? JSON.parse(b) : undefined; } },
    out,
  };
}

test('settings: non-admins get 403 and nothing changes', async () => {
  const { handler, row } = makeHandler({ githubClient: mockGithub() });
  const { res: r, out } = res();
  await handler.assignmentSettings()(req({ body: { workspace_only: true }, username: 'alice' }), r);
  assert.equal(out.status, 403);
  assert.equal(row.workspace_only, 0);
});

test('settings: an invalid body is a 400 that says why', async () => {
  const { handler } = makeHandler({ githubClient: mockGithub() });
  const { res: r, out } = res();
  await handler.assignmentSettings()(req({ body: { time_limit_minutes: 60 } }), r);
  assert.equal(out.status, 400);
  assert.match(out.body.error, /open and a close/);
});

test('settings: turning workspace-only on downgrades students with write access to read, but not the solution user', async () => {
  const calls = [];
  const { handler } = makeHandler({
    githubClient: mockGithub({ addCollaborator: async (o, repo, user, perm) => { calls.push([user, perm]); } }),
  });
  const { res: r, out } = res();
  await handler.assignmentSettings()(req({ body: { workspace_only: true } }), r);
  assert.equal(out.status, 200);
  assert.equal(out.body.assignment.workspace_only, 1);
  assert.deepEqual(calls.sort(), [['alice', 'pull'], ['bob', 'pull']]);
  assert.deepEqual(out.body.sync.updated.map(u => u.github_user).sort(), ['alice', 'bob']);
  assert.deepEqual(out.body.sync.failed, []);
});

test('settings: turning workspace-only off restores push to students who have read', async () => {
  const calls = [];
  const { handler } = makeHandler({
    assignment: { workspace_only: 1 },
    githubClient: mockGithub({
      getCollaboratorPermission: async (o, repo, user) => user === 'sol' ? 'write' : 'read',
      addCollaborator: async (o, repo, user, perm) => { calls.push([user, perm]); },
    }),
  });
  const { res: r, out } = res();
  await handler.assignmentSettings()(req({ body: { workspace_only: false } }), r);
  assert.equal(out.status, 200);
  assert.deepEqual(calls.sort(), [['alice', 'push'], ['bob', 'push']]);
});

test('settings: a pending invitation is replaced by one at the new level; no access and no invite is left alone', async () => {
  const calls = [];
  const deleted = [];
  const { handler } = makeHandler({
    githubClient: mockGithub({
      getCollaboratorPermission: async (o, repo, user) => user === 'sol' ? 'write' : 'none',
      listRepoInvitations: async (o, repo) => repo === 'hw1-alice' ? [{ id: 9, invitee: { login: 'Alice' } }] : [],
      deleteRepoInvitation: async (o, repo, id) => { deleted.push(id); },
      addCollaborator: async (o, repo, user, perm) => { calls.push([user, perm]); },
    }),
  });
  const { res: r, out } = res();
  await handler.assignmentSettings()(req({ body: { workspace_only: true } }), r);
  assert.equal(out.status, 200);
  assert.deepEqual(deleted, [9]);
  assert.deepEqual(calls, [['alice', 'pull']]);
});

test('settings: a closed assignment and an unchanged setting do not touch GitHub', async () => {
  for (const [assignment, body] of [[{ status: 'LOCKED' }, { workspace_only: true }], [{ workspace_only: 1 }, { workspace_only: true }]]) {
    let touched = false;
    const { handler } = makeHandler({ assignment, githubClient: mockGithub({ getCollaboratorPermission: async () => { touched = true; return 'write'; } }) });
    const { res: r, out } = res();
    await handler.assignmentSettings()(req({ body }), r);
    assert.equal(out.status, 200);
    assert.equal(out.body.sync, null);
    assert.equal(touched, false);
  }
});

test('settings: making an assignment timed removes students who have not finished, and their invitations', async () => {
  const removed = [];
  const deleted = [];
  const { handler } = makeHandler({
    isAttemptEnded: (id, user) => user === 'bob',
    githubClient: mockGithub({
      getCollaboratorPermission: async (o, repo, user) => user === 'alice' ? 'none' : 'write',
      listRepoInvitations: async (o, repo) => repo === 'hw1-alice' ? [{ id: 3, invitee: { login: 'alice' } }] : [],
      deleteRepoInvitation: async (o, repo, id) => { deleted.push(id); },
      removeCollaborator: async (o, repo, user) => { removed.push(user); },
      addCollaborator: async (o, repo, user, perm) => { removed.push(`${user}:${perm}`); },
    }),
  });
  const { res: r, out } = res();
  await handler.assignmentSettings()(req({ body: { time_limit_minutes: 60, opens_at: '2027-01-10T09:00Z', closes_at: '2027-01-10T12:00Z' } }), r);
  assert.equal(out.status, 200);
  assert.deepEqual(deleted, [3]);
  // alice: invite deleted, no collaborator to remove; bob finished: read; sol: untouched.
  assert.deepEqual(removed.sort(), ['bob:pull']);
  assert.deepEqual(out.body.sync.updated.map(u => [u.github_user, u.permission]).sort(), [['alice', 'none'], ['bob', 'pull']]);
});

test('settings: a GitHub failure for one student is reported, the others still change', async () => {
  const { handler } = makeHandler({
    githubClient: mockGithub({
      addCollaborator: async (o, repo, user) => { if (user === 'bob') throw new Error('boom'); },
    }),
  });
  const { res: r, out } = res();
  await handler.assignmentSettings()(req({ body: { workspace_only: true } }), r);
  assert.deepEqual(out.body.sync.updated.map(u => u.github_user), ['alice']);
  assert.deepEqual(out.body.sync.failed, [{ github_user: 'bob', error: 'boom' }]);
});

// Other places that grant access follow the setting

test('unlock: a workspace-only assignment goes back to read access, not write', async () => {
  const calls = [];
  const { handler } = makeHandler({
    assignment: { status: 'LOCKED', workspace_only: 1 },
    people: PEOPLE.filter(p => p.github_user !== 'sol'),
    githubClient: mockGithub({ addCollaborator: async (o, repo, user, perm) => { calls.push([user, perm]); } }),
  });
  const { res: r, out } = res();
  await handler.unlockAssignment()(req({ method: 'POST', url: '/api/assignments/5/unlock' }), r);
  assert.equal(out.body.unlocked, true);
  assert.deepEqual(calls.sort(), [['alice', 'pull'], ['bob', 'pull']]);
});

test('accept: a workspace-only assignment adds the student read-only', async () => {
  const calls = [];
  const { handler } = makeHandler({
    assignment: { workspace_only: 1 },
    githubClient: mockGithub({ addCollaborator: async (o, repo, user, perm) => { calls.push([user, perm]); } }),
  });
  const { res: r, out } = res();
  await handler.acceptAssignment()(req({ method: 'POST', url: '/api/assignments/5/accept', username: 'alice' }), r);
  assert.equal(out.status, 200);
  assert.deepEqual(calls, [['alice', 'pull']]);
});

test('resend: a workspace-only student is re-invited at read', async () => {
  const calls = [];
  const { handler } = makeHandler({
    assignment: { workspace_only: 1 },
    people: [PEOPLE[0]],
    githubClient: mockGithub({
      getCollaboratorPermission: async () => 'none',
      listRepoInvitations: async () => [{ id: 1, invitee: { login: 'alice' }, expired: true }],
      addCollaborator: async (o, repo, user, perm) => { calls.push([user, perm]); },
    }),
  });
  const { res: r, out } = res();
  await handler.resendInvites()(req({ method: 'POST', url: '/api/assignments/5/resend-invites' }), r);
  assert.equal(out.status, 200);
  assert.deepEqual(calls, [['alice', 'pull']]);
});
