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
    assert.equal(studentRepoPermission({ status, workspace_only: 1 }, 'alice'), 'pull');
  }
});

test('studentRepoPermission: the solution user always gets push, matched case-insensitively', () => {
  for (const status of ['PUBLISHED', 'LOCKED']) {
    assert.equal(studentRepoPermission({ status, workspace_only: 1, solution_github_user: 'Sol' }, 'sol'), 'push');
  }
});

// parseAssignmentSettings

test('parseAssignmentSettings: keeps only the keys given, and rejects bad values', () => {
  assert.deepEqual(parseAssignmentSettings({ workspace_only: true }), { settings: { workspace_only: true } });
  assert.deepEqual(parseAssignmentSettings({}), { settings: {} });
  assert.match(parseAssignmentSettings({ workspace_only: 'yes' }).error, /workspace_only/);
  assert.match(parseAssignmentSettings([]).error, /invalid_body/);
});

// courseStore.updateAssignmentSettings

test('courseStore updateAssignmentSettings: sets only the named settings', () => {
  const dbPath = path.join(os.tmpdir(), `courses-test-${Math.random().toString(36).slice(2)}.db`);
  try {
    const store = makeCourseStore(dbPath);
    const course = store.createCourse({ github_org: 'org' });
    const a = store.createAssignment({ course_id: course.id, template_repo: 'hw1', repo_prefix: 'hw1' });
    assert.equal(a.workspace_only, 0);
    let updated = store.updateAssignmentSettings(a.id, { workspace_only: true });
    assert.equal(updated.workspace_only, 1);
    updated = store.updateAssignmentSettings(a.id, {});
    assert.equal(updated.workspace_only, 1);
    assert.throws(() => store.updateAssignmentSettings(999, { workspace_only: true }), { code: 'NOT_FOUND' });
  } finally {
    for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(dbPath + suffix); } catch {} }
  }
});

// setupRepo

test('setupRepo: adds the student at the given permission', async () => {
  for (const [permission, expected] of [['pull', [['alice', 'pull'], ['ta', 'push']]], ['push', [['alice', 'push'], ['ta', 'push']]]]) {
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

function makeHandler({ assignment, githubClient, people = PEOPLE }) {
  const row = { id: 5, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'PUBLISHED', workspace_only: 0, ...assignment };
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
  await handler.assignmentSettings()(req({ body: { workspace_only: 'yes' } }), r);
  assert.equal(out.status, 400);
  assert.match(out.body.error, /workspace_only/);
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
