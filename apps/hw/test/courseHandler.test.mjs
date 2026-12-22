import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CourseHandler } from '../server/handlers/api/courseHandler.mjs';

const ADMIN = 'admin-user';

function makeHandler({ admins = new Set([ADMIN]), createCourse, getCourse, listCourses, updateCourse, deleteCourse, setCourseArchived, setCourseName, addCoursePerson, removeCoursePerson, githubClient, getCoursePeople, listAssignments, createAssignment, getAssignment, updateAssignment, deleteAssignment, getAssignmentPeople, listStudentAssignments, acceptAssignment, deleteAcceptance, getAcceptance, setAcceptanceUrls, getAssignmentWithCourse, setCourseCollaborators, setCanvasCourseId, listCourseRolesForUser, editableFiles, gradeUrl } = {}) {
  let nextId = 1;
  const courses = [];
  let nextAssignmentId = 1;
  const assignments = [];
  return new CourseHandler({
    adminUsernames: admins,
    createCourse: createCourse ?? (({ github_org, solution_github_user }) => {
      const course = { id: nextId++, github_org, solution_github_user: solution_github_user ?? null, collaborators: [], name: null, created_at: '2026-06-07 12:00:00' };
      courses.push(course);
      return course;
    }),
    getCourse: getCourse ?? ((id) => courses.find(c => c.id === id) ?? null),
    listCourses: listCourses ?? (() => courses),
    updateCourse: updateCourse ?? (({ id, solution_github_user }) => {
      const course = courses.find(c => c.id === id);
      if (!course) { const e = new Error('course not found'); e.code = 'NOT_FOUND'; throw e; }
      course.solution_github_user = solution_github_user ?? null;
      return course;
    }),
    deleteCourse: deleteCourse ?? ((id) => {
      const idx = courses.findIndex(c => c.id === id);
      if (idx === -1) { const e = new Error('course not found'); e.code = 'NOT_FOUND'; throw e; }
      courses.splice(idx, 1);
    }),
    setCourseArchived: setCourseArchived ?? (({ id, archived }) => {
      const course = courses.find(c => c.id === id);
      if (!course) { const e = new Error('course not found'); e.code = 'NOT_FOUND'; throw e; }
      course.archived_at = archived ? '2026-12-22 12:00:00' : null;
      return course;
    }),
    setCourseCollaborators: setCourseCollaborators ?? (() => {}),
    setCanvasCourseId: setCanvasCourseId ?? (() => {}),
    setCourseName: setCourseName ?? (({ course_id, name }) => {
      const course = courses.find(c => c.id === course_id);
      if (!course) { const e = new Error('course not found'); e.code = 'NOT_FOUND'; throw e; }
      course.name = name;
      return course;
    }),
    addCoursePerson: addCoursePerson ?? (() => ({ id: 1, role: null, github_user: 'alice-gh' })),
    removeCoursePerson: removeCoursePerson ?? (() => {}),
    getCoursePeople: getCoursePeople ?? (() => []),
    // Every test user is a student in the courses the tests use, unless a test
    // says otherwise: accepting and the student views need a roster row.
    listCourseRolesForUser: listCourseRolesForUser ?? (() => [1, 2, 3].map(course_id => ({ course_id, role: 'Student' }))),
    listAssignments: listAssignments ?? ((course_id) => assignments.filter(a => a.course_id === course_id)),
    createAssignment: createAssignment ?? (({ course_id, template_repo }) => {
      const a = { id: nextAssignmentId++, course_id, template_repo: template_repo ?? null, status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' };
      assignments.push(a);
      return a;
    }),
    getAssignment: getAssignment ?? ((id) => assignments.find(a => a.id === id) ?? null),
    updateAssignment: updateAssignment ?? (({ id, template_repo, status }) => {
      const a = assignments.find(a => a.id === id);
      if (!a) { const e = new Error('assignment not found'); e.code = 'NOT_FOUND'; throw e; }
      if (template_repo !== undefined) a.template_repo = template_repo;
      if (status !== undefined) a.status = status;
      return { ...a };
    }),
    deleteAssignment: deleteAssignment ?? ((id) => {
      const idx = assignments.findIndex(a => a.id === id);
      if (idx === -1) { const e = new Error('assignment not found'); e.code = 'NOT_FOUND'; throw e; }
      assignments.splice(idx, 1);
    }),
    getAssignmentPeople: getAssignmentPeople ?? (() => []),
    listStudentAssignments: listStudentAssignments ?? ((course_id) => assignments.filter(a => a.course_id === course_id && a.status !== 'UNPUBLISHED').map(a => ({ ...a, accepted: false }))),
    acceptAssignment: acceptAssignment ?? (() => {}),
    deleteAcceptance: deleteAcceptance ?? (() => {}),
    getAcceptance: getAcceptance ?? (() => null),
    setAcceptanceUrls: setAcceptanceUrls ?? (() => {}),
    getAssignmentWithCourse: getAssignmentWithCourse ?? (() => null),
    githubClient: githubClient ?? null,
    editableFiles: editableFiles ?? null,
    gradeUrl: gradeUrl ?? null,
  });
}

function makeReq({ method = 'GET', username = ADMIN, body = null, url = '/api/courses' } = {}) {
  const user = username !== null ? { github_username: username } : null;
  const raw = body === null ? null : typeof body === 'string' ? body : JSON.stringify(body);
  const chunks = raw !== null ? [Buffer.from(raw)] : [];
  return {
    method,
    url,
    user,
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        next: async () => i < chunks.length
          ? { value: chunks[i++], done: false }
          : { value: undefined, done: true },
      };
    },
  };
}

function makeRes() {
  let statusCode, body;
  return {
    res: {
      writeHead: (code) => { statusCode = code; },
      end: (b) => { body = b; },
    },
    get: () => ({ statusCode, body: body ? JSON.parse(body) : undefined }),
  };
}

function makeMockGithubClient(overrides = {}) {
  return {
    createRepoFromTemplate: async () => {},
    pollUntilReady: async () => ({ repoData: {}, defaultBranch: 'main', defaultBranchSha: 'abc123' }),
    updateRepo: async () => {},
    addCollaborator: async () => {},
    getCollaboratorPermission: async () => 'write',
    removeCollaborator: async () => {},
    listRepoInvitations: async () => [],
    deleteRepoInvitation: async () => {},
    getOrg: async () => ({ default_repository_permission: 'none' }),
    getOrgMembership: async () => null,
    inviteToOrg: async () => ({ state: 'pending' }),
    createRef: async () => {},
    getCommit: async () => ({ tree: { sha: 'tree123' } }),
    createCommit: async () => ({ sha: 'commit123' }),
    updateRef: async () => {},
    createPullRequest: async () => ({ html_url: 'https://github.com/myorg/cs101-hw1-student/pull/1' }),
    listPullRequests: async () => [],
    ...overrides,
  };
}

// list

test('courseHandler list: returns 200 with courses array for non-admin user', async () => {
  const handler = makeHandler({
    listCourses: () => [{ id: 1, github_org: 'my-org', canvas_course_id: null, created_at: '2026-06-07 12:00:00' }],
  });
  const { res, get } = makeRes();
  await handler.list()(makeReq({ username: 'other' }), res);
  assert.equal(get().statusCode, 200);
  assert.ok(Array.isArray(get().body.courses));
});

test('courseHandler list: returns 200 with courses array for admin', async () => {
  const handler = makeHandler({
    listCourses: () => [{ id: 1, github_org: 'my-org', canvas_course_id: null, created_at: '2026-06-07 12:00:00' }],
  });
  const { res, get } = makeRes();
  await handler.list()(makeReq(), res);
  assert.equal(get().statusCode, 200);
  assert.ok(Array.isArray(get().body.courses));
  assert.equal(get().body.courses[0].github_org, 'my-org');
});

test('courseHandler list: a non-admin sees only courses they are on the roster of or the solution user for', async () => {
  const handler = makeHandler({
    listCourses: () => [
      { id: 1, github_org: 'org-1', solution_github_user: null },
      { id: 2, github_org: 'org-2', solution_github_user: 'Other' },
      { id: 3, github_org: 'org-3', solution_github_user: null },
    ],
    listCourseRolesForUser: (u) => u === 'other' ? [{ course_id: 1, role: 'Student' }] : [],
  });
  const { res, get } = makeRes();
  await handler.list()(makeReq({ username: 'other' }), res);
  assert.deepEqual(get().body.courses.map(c => c.id), [1, 2]);
  const outsider = makeRes();
  await handler.list()(makeReq({ username: 'stranger' }), outsider.res);
  assert.deepEqual(outsider.get().body.courses, []);
});

test('courseHandler list: returns empty courses array when no courses exist', async () => {
  const handler = makeHandler({ listCourses: () => [] });
  const { res, get } = makeRes();
  await handler.list()(makeReq(), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.courses, []);
});

// create

test('courseHandler create: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', username: 'other', body: { github_org: 'org' } }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler create: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', username: null, body: { github_org: 'org' } }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler create: returns 400 for invalid JSON body', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: 'not-json' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

test('courseHandler create: returns 400 for empty body', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: '' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

test('courseHandler create: returns 400 when github_org is missing', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: {} }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'github_org is required');
});

test('courseHandler create: returns 400 when github_org is empty string', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: '   ' } }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'github_org is required');
});

test('courseHandler create: returns 201 with course on success', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: 'my-org' } }), res);
  assert.equal(get().statusCode, 201);
  assert.equal(get().body.course.github_org, 'my-org');
});

test('courseHandler create: trims whitespace from github_org', async () => {
  let received;
  const handler = makeHandler({
    createCourse: (args) => { received = args; return { id: 1, ...args, created_at: '2026-06-07 12:00:00' }; },
  });
  const { res } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: '  my-org  ' } }), res);
  assert.equal(received.github_org, 'my-org');
});

test('courseHandler create: sets course name when provided', async () => {
  let namedArgs;
  const handler = makeHandler({
    setCourseName: (args) => { namedArgs = args; return { id: 1, github_org: 'my-org', name: args.name }; },
  });
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: 'my-org', name: 'Intro to CS' } }), res);
  assert.equal(get().statusCode, 201);
  assert.equal(namedArgs.name, 'Intro to CS');
});

test('courseHandler create: skips setCourseName when name is not provided', async () => {
  let called = false;
  const handler = makeHandler({ setCourseName: () => { called = true; } });
  const { res } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: 'my-org' } }), res);
  assert.equal(called, false);
});

test('courseHandler create: returns 409 on duplicate github_org', async () => {
  const err = new Error('github_org already exists');
  err.code = 'DUPLICATE';
  const handler = makeHandler({ createCourse: () => { throw err; } });
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: 'my-org' } }), res);
  assert.equal(get().statusCode, 409);
  assert.equal(get().body.error, 'github_org already exists');
});

// update

test('courseHandler update: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.update()(makeReq({ method: 'PATCH', username: 'other', url: '/api/courses/1', body: { solution_github_user: 'solver' } }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler update: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.update()(makeReq({ method: 'PATCH', username: null, url: '/api/courses/1', body: { solution_github_user: 'solver' } }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler update: returns 400 for invalid JSON body', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.update()(makeReq({ method: 'PATCH', url: '/api/courses/1', body: 'not-json' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

test('courseHandler update: returns 200 with updated course on success', async () => {
  let received;
  const stored = { id: 1, github_org: 'my-org', solution_github_user: null, name: null, created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({
    updateCourse: (args) => { received = args; stored.solution_github_user = args.solution_github_user; return stored; },
    getCourse: (id) => id === 1 ? stored : null,
  });
  const { res, get } = makeRes();
  await handler.update()(makeReq({ method: 'PATCH', url: '/api/courses/1', body: { solution_github_user: 'solver' } }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.course.solution_github_user, 'solver');
  assert.equal(received.id, 1);
});

test('courseHandler update: sets course name when provided', async () => {
  let namedArgs;
  const stored = { id: 1, github_org: 'my-org', name: null, created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? stored : null,
    updateCourse: ({ id }) => id === 1 ? stored : (() => { const e = new Error('course not found'); e.code = 'NOT_FOUND'; throw e; })(),
    setCourseName: (args) => { namedArgs = args; stored.name = args.name; return stored; },
  });
  const { res, get } = makeRes();
  await handler.update()(makeReq({ method: 'PATCH', url: '/api/courses/1', body: { name: 'Intro to CS' } }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(namedArgs.name, 'Intro to CS');
});

test('courseHandler update: returns 404 when course not found', async () => {
  const err = new Error('course not found');
  err.code = 'NOT_FOUND';
  const handler = makeHandler({ updateCourse: () => { throw err; } });
  const { res, get } = makeRes();
  await handler.update()(makeReq({ method: 'PATCH', url: '/api/courses/99', body: { solution_github_user: 'solver' } }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'course not found');
});

// deleteCourse

test('courseHandler deleteCourse: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.deleteCourse()(makeReq({ method: 'DELETE', url: '/api/courses/1', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler deleteCourse: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.deleteCourse()(makeReq({ method: 'DELETE', url: '/api/courses/1', username: null }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler deleteCourse: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.deleteCourse()(makeReq({ method: 'DELETE', url: '/api/courses/abc' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler deleteCourse: returns 404 when course not found', async () => {
  const err = new Error('course not found');
  err.code = 'NOT_FOUND';
  const handler = makeHandler({ deleteCourse: () => { throw err; } });
  const { res, get } = makeRes();
  await handler.deleteCourse()(makeReq({ method: 'DELETE', url: '/api/courses/99' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'course not found');
});

test('courseHandler deleteCourse: returns 204 on success', async () => {
  let deletedId;
  const handler = makeHandler({ deleteCourse: (id) => { deletedId = id; } });
  const { res, get } = makeRes();
  await handler.deleteCourse()(makeReq({ method: 'DELETE', url: '/api/courses/1' }), res);
  assert.equal(get().statusCode, 204);
  assert.equal(deletedId, 1);
});

// listRepos

test('courseHandler listRepos: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.listRepos()(makeReq({ url: '/api/courses/1/repos', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler listRepos: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.listRepos()(makeReq({ url: '/api/courses/1/repos', username: null }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler listRepos: returns 404 when course not found', async () => {
  const handler = makeHandler({ getCourse: () => null });
  const { res, get } = makeRes();
  await handler.listRepos()(makeReq({ url: '/api/courses/99/repos' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'course not found');
});

test('courseHandler listRepos: returns 503 when githubClient not configured', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getCourse: (id) => id === 1 ? stored : null });
  const { res, get } = makeRes();
  await handler.listRepos()(makeReq({ url: '/api/courses/1/repos' }), res);
  assert.equal(get().statusCode, 503);
  assert.equal(get().body.error, 'github not configured');
});

test('courseHandler listRepos: returns 200 with repos array on success', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  const repos = [{ id: 10, name: 'template-repo', html_url: 'https://github.com/my-org/template-repo', is_template: true }];
  const githubClient = { listOrgRepos: async () => repos };
  const handler = makeHandler({ getCourse: (id) => id === 1 ? stored : null, githubClient });
  const { res, get } = makeRes();
  await handler.listRepos()(makeReq({ url: '/api/courses/1/repos' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.repos, repos);
});

test('courseHandler listRepos: calls listOrgRepos with org name and templatesOnly:true', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  let calledWith;
  const githubClient = { listOrgRepos: async (org, opts) => { calledWith = { org, opts }; return []; } };
  const handler = makeHandler({ getCourse: (id) => id === 1 ? stored : null, githubClient });
  const { res } = makeRes();
  await handler.listRepos()(makeReq({ url: '/api/courses/1/repos' }), res);
  assert.equal(calledWith.org, 'my-org');
  assert.deepEqual(calledWith.opts, { templatesOnly: true });
});

test('courseHandler listRepos: returns 502 when github API throws', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  const githubClient = { listOrgRepos: async () => { throw new Error('API rate limited'); } };
  const handler = makeHandler({ getCourse: (id) => id === 1 ? stored : null, githubClient });
  const { res, get } = makeRes();
  await handler.listRepos()(makeReq({ url: '/api/courses/1/repos' }), res);
  assert.equal(get().statusCode, 502);
  assert.equal(get().body.error, 'API rate limited');
});

// listAssignments

test('courseHandler listAssignments: non-admin gets student view (published+ with accepted flag)', async () => {
  const course = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  const studentAssignments = [
    { id: 2, course_id: 1, template_repo: 'hw1', status: 'PUBLISHED', accepted: false, created_at: '2026-06-07 12:00:00' },
  ];
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? course : null,
    listStudentAssignments: () => studentAssignments,
  });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.assignments, studentAssignments);
});

test('courseHandler listAssignments: returns 403 for a user not on the course roster', async () => {
  let studentCalled = false;
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? { id: 1, github_org: 'my-org', solution_github_user: null } : null,
    listStudentAssignments: () => { studentCalled = true; return []; },
    listCourseRolesForUser: () => [],
  });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'stranger' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(studentCalled, false);
});

test('courseHandler listAssignments: non-admin calls listStudentAssignments not listAssignments', async () => {
  const course = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  let studentCalled = false;
  let adminCalled = false;
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? course : null,
    listAssignments: () => { adminCalled = true; return []; },
    listStudentAssignments: () => { studentCalled = true; return []; },
  });
  const { res } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.equal(studentCalled, true);
  assert.equal(adminCalled, false);
});

test('courseHandler listAssignments: admin calls listAssignments not listStudentAssignments', async () => {
  const course = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  let studentCalled = false;
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? course : null,
    listStudentAssignments: () => { studentCalled = true; return []; },
  });
  const { res } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments' }), res);
  assert.equal(studentCalled, false);
});

test('courseHandler listAssignments: student view flags a pending invitation on an open accepted repo', async () => {
  const course = { id: 1, github_org: 'my-org', name: null, created_at: '2026-06-07 12:00:00' };
  const repo_url = 'https://github.com/my-org/hw1-Student';
  let calledWith;
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? course : null,
    listStudentAssignments: () => [{ id: 2, course_id: 1, status: 'PUBLISHED', accepted: true, repo_url }],
    githubClient: makeMockGithubClient({
      listRepoInvitations: async (owner, repo) => {
        calledWith = [owner, repo];
        return [{ id: 9, invitee: { login: 'student' }, expired: false }, { id: 10, invitee: { login: 'ta' }, expired: true }];
      },
    }),
  });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'Student' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(calledWith, ['my-org', 'hw1-Student']);
  assert.deepEqual(get().body.assignments[0].invite, { url: `${repo_url}/invitations`, expired: false });
});

test('courseHandler listAssignments: student view marks an expired invitation', async () => {
  const course = { id: 1, github_org: 'my-org', name: null, created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? course : null,
    listStudentAssignments: () => [{ id: 2, course_id: 1, status: 'PREVIEW', accepted: true, repo_url: 'https://github.com/my-org/hw1-student' }],
    githubClient: makeMockGithubClient({
      listRepoInvitations: async () => [{ id: 9, invitee: { login: 'student' }, expired: true }],
    }),
  });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.equal(get().body.assignments[0].invite.expired, true);
});

test('courseHandler listAssignments: student view skips invite lookup for locked, unaccepted or invite-free repos', async () => {
  const course = { id: 1, github_org: 'my-org', name: null, created_at: '2026-06-07 12:00:00' };
  const lookedUp = [];
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? course : null,
    listStudentAssignments: () => [
      { id: 2, course_id: 1, status: 'LOCKED', accepted: true, repo_url: 'https://github.com/my-org/hw1-student' },
      { id: 3, course_id: 1, status: 'PUBLISHED', accepted: false, repo_url: null },
      { id: 4, course_id: 1, status: 'PUBLISHED', accepted: true, repo_url: 'https://github.com/my-org/hw3-student' },
    ],
    githubClient: makeMockGithubClient({
      listRepoInvitations: async (owner, repo) => { lookedUp.push(repo); return []; },
    }),
  });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.deepEqual(lookedUp, ['hw3-student']);
  assert.ok(get().body.assignments.every(a => a.invite === undefined));
});

test('courseHandler listAssignments: student view still loads when the invite lookup fails', async () => {
  const course = { id: 1, github_org: 'my-org', name: null, created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? course : null,
    listStudentAssignments: () => [{ id: 2, course_id: 1, status: 'PUBLISHED', accepted: true, repo_url: 'https://github.com/my-org/hw1-student' }],
    githubClient: makeMockGithubClient({ listRepoInvitations: async () => { throw new Error('rate limited'); } }),
  });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.assignments[0].invite, undefined);
});

test('courseHandler listAssignments: returns 404 when course not found', async () => {
  const handler = makeHandler({ getCourse: () => null });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/99/assignments' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'course not found');
});

test('courseHandler listAssignments: returns 200 with assignments array', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  const storedAssignments = [
    { id: 1, course_id: 1, template_repo: 'hw1', status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' },
  ];
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? stored : null,
    listAssignments: () => storedAssignments,
  });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.assignments, storedAssignments);
});

test('courseHandler listAssignments: returns empty array when no assignments', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getCourse: (id) => id === 1 ? stored : null, listAssignments: () => [] });
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.assignments, []);
});

// createAssignment

test('courseHandler createAssignment: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.createAssignment()(makeReq({ method: 'POST', url: '/api/courses/1/assignments', username: 'other', body: {} }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler createAssignment: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.createAssignment()(makeReq({ method: 'POST', url: '/api/courses/1/assignments', username: null, body: {} }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler createAssignment: returns 404 when course not found', async () => {
  const handler = makeHandler({ getCourse: () => null });
  const { res, get } = makeRes();
  await handler.createAssignment()(makeReq({ method: 'POST', url: '/api/courses/99/assignments', body: {} }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'course not found');
});

test('courseHandler createAssignment: returns 400 for invalid JSON body', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getCourse: (id) => id === 1 ? stored : null });
  const { res, get } = makeRes();
  await handler.createAssignment()(makeReq({ method: 'POST', url: '/api/courses/1/assignments', body: 'not-json' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

test('courseHandler createAssignment: returns 201 with assignment on success', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getCourse: (id) => id === 1 ? stored : null });
  const { res, get } = makeRes();
  await handler.createAssignment()(makeReq({ method: 'POST', url: '/api/courses/1/assignments', body: { template_repo: 'hw1' } }), res);
  assert.equal(get().statusCode, 201);
  assert.equal(get().body.assignment.template_repo, 'hw1');
  assert.equal(get().body.assignment.status, 'UNPUBLISHED');
  assert.equal(get().body.assignment.course_id, 1);
});

test('courseHandler createAssignment: trims whitespace from template_repo', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  let received;
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? stored : null,
    createAssignment: (args) => { received = args; return { id: 1, ...args, status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' }; },
  });
  const { res } = makeRes();
  await handler.createAssignment()(makeReq({ method: 'POST', url: '/api/courses/1/assignments', body: { template_repo: '  hw1  ' } }), res);
  assert.equal(received.template_repo, 'hw1');
});

test('courseHandler createAssignment: template_repo is null when empty string', async () => {
  const stored = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07 12:00:00' };
  let received;
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? stored : null,
    createAssignment: (args) => { received = args; return { id: 1, ...args, status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' }; },
  });
  const { res } = makeRes();
  await handler.createAssignment()(makeReq({ method: 'POST', url: '/api/courses/1/assignments', body: { template_repo: '   ' } }), res);
  assert.equal(received.template_repo, null);
});

// deleteAssignment

test('courseHandler deleteAssignment: returns 500 instead of throwing when the store fails', async () => {
  const handler = makeHandler({
    getAssignment: () => ({ id: 1, status: 'UNPUBLISHED' }),
    deleteAssignment: () => { throw new Error('FOREIGN KEY constraint failed'); },
  });
  const { res, get } = makeRes();
  await handler.deleteAssignment()(makeReq({ method: 'DELETE', url: '/api/assignments/1' }), res);
  assert.equal(get().statusCode, 500);
  assert.equal(get().body.error, 'FOREIGN KEY constraint failed');
});

test('courseHandler deleteAssignment: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.deleteAssignment()(makeReq({ method: 'DELETE', url: '/api/assignments/1', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler deleteAssignment: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.deleteAssignment()(makeReq({ method: 'DELETE', url: '/api/assignments/1', username: null }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler deleteAssignment: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.deleteAssignment()(makeReq({ method: 'DELETE', url: '/api/assignments/abc' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler deleteAssignment: returns 404 when assignment not found', async () => {
  const err = new Error('assignment not found');
  err.code = 'NOT_FOUND';
  const handler = makeHandler({ getAssignment: () => ({ id: 99, status: 'UNPUBLISHED' }), deleteAssignment: () => { throw err; } });
  const { res, get } = makeRes();
  await handler.deleteAssignment()(makeReq({ method: 'DELETE', url: '/api/assignments/99' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

for (const status of ['UNPUBLISHED', 'PREVIEW']) {
  test(`courseHandler deleteAssignment: returns 204 for a ${status} assignment`, async () => {
    let deletedId;
    const h = makeHandler({
      getAssignment: (id) => id === 1 ? { id: 1, course_id: 1, template_repo: 'hw1', status } : null,
      deleteAssignment: (id) => { deletedId = id; },
    });
    const { res, get } = makeRes();
    await h.deleteAssignment()(makeReq({ method: 'DELETE', url: '/api/assignments/1' }), res);
    assert.equal(get().statusCode, 204);
    assert.equal(deletedId, 1);
  });
}

for (const status of ['PUBLISHED', 'LOCKED', 'SOLUTION']) {
  test(`courseHandler deleteAssignment: refuses with 422 for a ${status} assignment`, async () => {
    let deleted = false;
    const h = makeHandler({
      getAssignment: () => ({ id: 1, course_id: 1, template_repo: 'hw1', status }),
      deleteAssignment: () => { deleted = true; },
    });
    const { res, get } = makeRes();
    await h.deleteAssignment()(makeReq({ method: 'DELETE', url: '/api/assignments/1' }), res);
    assert.equal(get().statusCode, 422);
    assert.match(get().body.error, new RegExp(status));
    assert.equal(deleted, false);
  });
}

test('courseHandler deleteAssignment: returns 404 without deleting when the assignment does not exist', async () => {
  let deleted = false;
  const h = makeHandler({ getAssignment: () => null, deleteAssignment: () => { deleted = true; } });
  const { res, get } = makeRes();
  await h.deleteAssignment()(makeReq({ method: 'DELETE', url: '/api/assignments/42' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(deleted, false);
});

// patchAssignment

test('courseHandler patchAssignment: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/1', username: 'other', body: { status: 'PUBLISHED' } }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler patchAssignment: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/1', username: null, body: { status: 'PUBLISHED' } }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler patchAssignment: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/abc', body: { status: 'PUBLISHED' } }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler patchAssignment: returns 400 for invalid JSON body', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/1', body: 'not-json' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

test('courseHandler patchAssignment: returns 400 when status is missing', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: null, status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getAssignment: (id) => id === 1 ? assignment : null });
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/1', body: {} }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'status is required');
});

test('courseHandler patchAssignment: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null });
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/99', body: { status: 'PUBLISHED' } }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

test('courseHandler patchAssignment: returns 422 for UNPUBLISHED -> LOCKED (skip)', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: null, status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getAssignment: (id) => id === 1 ? assignment : null });
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/1', body: { status: 'LOCKED' } }), res);
  assert.equal(get().statusCode, 422);
  assert.match(get().body.error, /cannot transition from UNPUBLISHED to LOCKED/);
});

test('courseHandler patchAssignment: returns 422 for LOCKED -> UNPUBLISHED', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: null, status: 'LOCKED', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getAssignment: (id) => id === 1 ? assignment : null });
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/1', body: { status: 'UNPUBLISHED' } }), res);
  assert.equal(get().statusCode, 422);
});

const VALID_TRANSITIONS = [
  ['UNPUBLISHED', 'PREVIEW'],
  ['PREVIEW', 'UNPUBLISHED'],
  ['PREVIEW', 'PUBLISHED'],
  ['PUBLISHED', 'PREVIEW'],
  ['PUBLISHED', 'LOCKED'],
  ['LOCKED', 'PUBLISHED'],
];

for (const [from, to] of VALID_TRANSITIONS) {
  test(`courseHandler patchAssignment: returns 200 for ${from} -> ${to}`, async () => {
    const assignment = { id: 1, course_id: 1, template_repo: null, status: from, created_at: '2026-06-07 12:00:00' };
    const handler = makeHandler({
      getAssignment: (id) => id === 1 ? { ...assignment } : null,
      updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    });
    const { res, get } = makeRes();
    await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/1', body: { status: to } }), res);
    assert.equal(get().statusCode, 200);
    assert.equal(get().body.assignment.status, to);
  });
}

test('courseHandler patchAssignment: calls updateAssignment with correct id and status', async () => {
  const assignment = { id: 5, course_id: 1, template_repo: 'hw1', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
  let receivedArgs;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? { ...assignment } : null,
    updateAssignment: (args) => { receivedArgs = args; assignment.status = args.status; return { ...assignment }; },
  });
  const { res } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/5', body: { status: 'LOCKED' } }), res);
  assert.equal(receivedArgs.id, 5);
  assert.equal(receivedArgs.status, 'LOCKED');
});

function makePointsHandler({ from, files, editableFiles }) {
  const assignment = { id: 7, course_id: 3, template_repo: 'hw1', status: from, created_at: '2026-06-07 12:00:00' };
  const calls = [];
  const handler = makeHandler({
    getAssignment: (id) => id === 7 ? { ...assignment } : null,
    updateAssignment: ({ status }) => { assignment.status = status; return { ...assignment }; },
    gradeUrl: 'https://grade.example',
    editableFiles: editableFiles ?? (async (user, courseId, assignmentId) => { calls.push({ user, courseId, assignmentId }); return files; }),
  });
  return { handler, calls };
}

for (const [from, to] of [['UNPUBLISHED', 'PREVIEW'], ['PREVIEW', 'PUBLISHED']]) {
  test(`courseHandler patchAssignment: ${from} -> ${to} with no points in grade returns the grade page to assign them`, async () => {
    const { handler, calls } = makePointsHandler({ from, files: [] });
    const { res, get } = makeRes();
    await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/7', body: { status: to } }), res);
    assert.equal(get().statusCode, 200);
    assert.equal(get().body.assignment.status, to);
    assert.equal(get().body.pointsSetupUrl, 'https://grade.example/assignment/?courseId=3&id=7');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].courseId, 3);
    assert.equal(calls[0].assignmentId, 7);
    assert.equal(calls[0].user.github_username, ADMIN);
  });
}

test('courseHandler patchAssignment: PREVIEW with points in grade returns no pointsSetupUrl', async () => {
  const { handler } = makePointsHandler({ from: 'UNPUBLISHED', files: ['src/Main.java'] });
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/7', body: { status: 'PREVIEW' } }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.pointsSetupUrl, undefined);
});

test('courseHandler patchAssignment: transitions away from student access skip the points check', async () => {
  const { handler, calls } = makePointsHandler({ from: 'PREVIEW', files: [] });
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/7', body: { status: 'UNPUBLISHED' } }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.pointsSetupUrl, undefined);
  assert.equal(calls.length, 0);
});

test('courseHandler patchAssignment: grade being unreachable does not fail the transition', async () => {
  const { handler } = makePointsHandler({ from: 'UNPUBLISHED', editableFiles: async () => { throw new Error('grade editable-files 502'); } });
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/7', body: { status: 'PREVIEW' } }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.assignment.status, 'PREVIEW');
  assert.equal(get().body.pointsSetupUrl, undefined);
});

// acceptAssignment

test('courseHandler acceptAssignment: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/abc/accept' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler acceptAssignment: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/99/accept' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

test('courseHandler acceptAssignment: returns 422 when assignment is not PUBLISHED', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: 'hw1', status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getAssignment: (id) => id === 1 ? assignment : null });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/1/accept' }), res);
  assert.equal(get().statusCode, 422);
  assert.equal(get().body.error, 'assignment not published');
});

test('courseHandler acceptAssignment: returns 422 when assignment is LOCKED', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: 'hw1', status: 'LOCKED', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getAssignment: (id) => id === 1 ? assignment : null });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/1/accept' }), res);
  assert.equal(get().statusCode, 422);
});

test('courseHandler patchAssignment: returns 422 for UNPUBLISHED -> PUBLISHED (must preview first)', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: null, status: 'UNPUBLISHED', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getAssignment: (id) => id === 1 ? { ...assignment } : null });
  const { res, get } = makeRes();
  await handler.patchAssignment()(makeReq({ method: 'PATCH', url: '/api/assignments/1', body: { status: 'PUBLISHED' } }), res);
  assert.equal(get().statusCode, 422);
});

test('courseHandler acceptAssignment: returns 200 on PREVIEW for the solution user (case-insensitive)', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: 'hw1', status: 'PREVIEW', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({
    getAssignment: (id) => id === 1 ? assignment : null,
    getAssignmentWithCourse: () => ({ ...assignment, github_org: 'my-org', solution_github_user: 'Sol-User' }),
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/1/accept', username: 'sol-user' }), res);
  assert.equal(get().statusCode, 200);
});

test('courseHandler acceptAssignment: returns 422 on PREVIEW for anyone but the solution user', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: 'hw1', status: 'PREVIEW', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({
    getAssignment: (id) => id === 1 ? assignment : null,
    getAssignmentWithCourse: () => ({ ...assignment, github_org: 'my-org', solution_github_user: 'sol-user' }),
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/1/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 422);
  assert.equal(get().body.error, 'assignment not published');
});

test('courseHandler acceptAssignment: returns 403 for a user not on the course roster, without provisioning', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
  let acceptCalled = false;
  let githubCalled = false;
  const githubClient = new Proxy({}, { get: () => () => { githubCalled = true; return Promise.resolve(null); } });
  const handler = makeHandler({
    getAssignment: (id) => id === 1 ? assignment : null,
    getAssignmentWithCourse: () => ({ ...assignment, github_org: 'my-org', solution_github_user: 'sol-user' }),
    listCourseRolesForUser: () => [{ course_id: 2, role: 'Student' }],
    acceptAssignment: () => { acceptCalled = true; },
    githubClient,
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/1/accept', username: 'stranger' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(acceptCalled, false);
  assert.equal(githubCalled, false);
});

test('courseHandler acceptAssignment: the solution user may accept a PREVIEW without a roster row', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: 'hw1', status: 'PREVIEW', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({
    getAssignment: (id) => id === 1 ? assignment : null,
    getAssignmentWithCourse: () => ({ ...assignment, github_org: 'my-org', solution_github_user: 'sol-user' }),
    listCourseRolesForUser: () => [],
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/1/accept', username: 'sol-user' }), res);
  assert.equal(get().statusCode, 200);
});

test('courseHandler acceptAssignment: returns 200 with assignment on PUBLISHED', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: 'hw1', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
  const handler = makeHandler({ getAssignment: (id) => id === 1 ? assignment : null });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/1/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.assignment.id, 1);
  assert.equal(get().body.assignment.status, 'PUBLISHED');
});

test('courseHandler acceptAssignment: calls acceptAssignment with assignment_id and github_user', async () => {
  const assignment = { id: 3, course_id: 1, template_repo: 'hw2', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
  let acceptArgs;
  const handler = makeHandler({
    getAssignment: (id) => id === 3 ? assignment : null,
    acceptAssignment: (args) => { acceptArgs = args; },
  });
  const { res } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/3/accept', username: 'student-gh' }), res);
  assert.equal(acceptArgs.assignment_id, 3);
  assert.equal(acceptArgs.github_user, 'student-gh');
});

test('courseHandler acceptAssignment: skips provisioning and accepts immediately when no githubClient', async () => {
  const assignment = { id: 5, course_id: 1, template_repo: 'hw1', repo_prefix: 'cs101-hw1', status: 'PUBLISHED' };
  let acceptCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    acceptAssignment: () => { acceptCalled = true; },
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.assignment.id, 5);
  assert.equal(acceptCalled, true);
});

test('courseHandler acceptAssignment: skips provisioning when template_repo is null', async () => {
  const assignment = { id: 5, course_id: 1, template_repo: null, repo_prefix: 'cs101-hw1', status: 'PUBLISHED' };
  let acceptCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    acceptAssignment: () => { acceptCalled = true; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(acceptCalled, true);
});

test('courseHandler acceptAssignment: skips provisioning when repo_prefix is null', async () => {
  const assignment = { id: 5, course_id: 1, template_repo: 'hw1', repo_prefix: null, status: 'PUBLISHED' };
  let acceptCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    acceptAssignment: () => { acceptCalled = true; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(acceptCalled, true);
});

test('courseHandler acceptAssignment: returns cached repo_url/pr_url without re-running provisioning', async () => {
  const assignment = { id: 5, course_id: 1, template_repo: 'hw1', repo_prefix: 'cs101-hw1', status: 'PUBLISHED' };
  let createRepoCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAcceptance: () => ({ assignment_id: 5, github_user: 'student', repo_url: 'https://github.com/myorg/cached-repo', pr_url: 'https://github.com/myorg/cached-repo/pull/1' }),
    getAssignmentWithCourse: (id) => id === 5 ? { ...assignment, github_org: 'myorg', course_id: 1 } : null,
    githubClient: makeMockGithubClient({ createRepoFromTemplate: async () => { createRepoCalled = true; } }),
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.repoUrl, 'https://github.com/myorg/cached-repo');
  assert.equal(get().body.prUrl, 'https://github.com/myorg/cached-repo/pull/1');
  assert.equal(createRepoCalled, false);
});

test('courseHandler acceptAssignment: provisioning success returns steps and calls acceptAssignment + setAcceptanceUrls', async () => {
  const assignment = { id: 6, course_id: 1, template_repo: 'hw1', repo_prefix: 'cs101-hw1', status: 'PUBLISHED' };
  let acceptArgs, setUrlsArgs;
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAcceptance: () => null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, github_org: 'myorg', course_id: 1 } : null,
    getPersonByGithubUser: () => null,
    acceptAssignment: (args) => { acceptArgs = args; },
    setAcceptanceUrls: (args) => { setUrlsArgs = args; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/6/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  // steps excludes set_description because studentName is null
  assert.deepEqual(get().body.steps, ['create_repo', 'wait_repo_ready', 'add_collaborators', 'create_branch', 'create_pr']);
  assert.equal(acceptArgs.assignment_id, 6);
  assert.equal(acceptArgs.github_user, 'student');
  assert.equal(setUrlsArgs.repo_url, 'https://github.com/myorg/cs101-hw1-student');
  assert.equal(setUrlsArgs.pr_url, 'https://github.com/myorg/cs101-hw1-student/pull/1');
});

test('courseHandler acceptAssignment: provisioning failure returns 500 with failedStep and does not call acceptAssignment', async () => {
  const assignment = { id: 7, course_id: 1, template_repo: 'hw1', repo_prefix: 'cs101-hw1', status: 'PUBLISHED' };
  let acceptCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 7 ? assignment : null,
    getAcceptance: () => null,
    getAssignmentWithCourse: (id) => id === 7 ? { ...assignment, github_org: 'myorg', course_id: 1 } : null,
    getPersonByGithubUser: () => null,
    acceptAssignment: () => { acceptCalled = true; },
    githubClient: makeMockGithubClient({
      createRepoFromTemplate: async () => { throw Object.assign(new Error('GitHub unavailable'), { status: 503 }); },
    }),
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/7/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 500);
  assert.equal(get().body.failedStep, 'create_repo');
  assert.deepEqual(get().body.completedSteps, []);
  assert.equal(acceptCalled, false);
});

test('courseHandler acceptAssignment: provisioning failure includes completed steps before the failure', async () => {
  const assignment = { id: 8, course_id: 1, template_repo: 'hw1', repo_prefix: 'cs101-hw1', status: 'PUBLISHED' };
  const handler = makeHandler({
    getAssignment: (id) => id === 8 ? assignment : null,
    getAcceptance: () => null,
    getAssignmentWithCourse: (id) => id === 8 ? { ...assignment, github_org: 'myorg', course_id: 1 } : null,
    getPersonByGithubUser: () => null,
    githubClient: makeMockGithubClient({
      addCollaborator: async () => { throw Object.assign(new Error('collaborator error'), { status: 500 }); },
    }),
  });
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/8/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 500);
  assert.equal(get().body.failedStep, 'add_collaborators');
  assert.deepEqual(get().body.completedSteps, ['create_repo', 'wait_repo_ready']);
});

// getAssignmentRepoInfo

function makeRepoInfoGithubClient(overrides = {}) {
  return {
    getRepo: async () => ({ default_branch: 'main' }),
    getRef: async (owner, repo, ref) => ({
      object: { sha: ref === 'heads/questions' ? 'student-questions-sha' : 'template-sha' },
    }),
    getCommit: async (owner, repo, sha) => ({ tree: { sha: `tree-${sha}` } }),
    listCommits: async () => [
      { commit: { committer: { date: '2026-06-07T10:00:00Z' }, author: { date: '2026-06-07T10:00:00Z' } } },
      { commit: { committer: { date: '2026-06-06T09:00:00Z' }, author: { date: '2026-06-06T09:00:00Z' } } },
    ],
    getCollaboratorPermission: async () => 'write',
    listRepoInvitations: async () => [],
    ...overrides,
  };
}

const REPO_INFO_ASSIGNMENT = { id: 5, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
const REPO_INFO_COURSE = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07' };
const REPO_INFO_PEOPLE = [
  { id: 10, name: 'Alice', canvas_user_id: '100', github_user: 'alice', role: 'StudentEnrollment', accepted: 1, accepted_at: '2026-06-07', repo_url: 'https://github.com/my-org/hw1-alice', pr_url: null },
];

test('courseHandler getAssignmentRepoInfo: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler getAssignmentRepoInfo: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info', username: null }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler getAssignmentRepoInfo: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/abc/repo-info' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler getAssignmentRepoInfo: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/99/repo-info' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

test('courseHandler getAssignmentRepoInfo: returns 503 when githubClient not configured', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 503);
  assert.equal(get().body.error, 'github not configured');
});

test('courseHandler getAssignmentRepoInfo: returns 200 with empty repoInfo when no students have repos', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => [
      { id: 10, name: 'Alice', github_user: 'alice', role: 'StudentEnrollment', accepted: 0, repo_url: null, pr_url: null },
    ],
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.repoInfo, []);
});

test('courseHandler getAssignmentRepoInfo: returns 200 with empty repoInfo when people list is empty', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => [],
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.repoInfo, []);
});

test('courseHandler getAssignmentRepoInfo: returns commit_count equal to number of commits returned', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.repoInfo[0].github_user, 'alice');
  assert.equal(get().body.repoInfo[0].commit_count, 2);
});

test('courseHandler getAssignmentRepoInfo: returns latest_commit_at from first commit committer date', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].latest_commit_at, '2026-06-07T10:00:00Z');
});

test('courseHandler getAssignmentRepoInfo: questions_stale is true when questions branch tree SHA differs from template HEAD tree SHA', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getRef: async (owner, repo, ref) => ({
        object: { sha: ref === 'heads/questions' ? 'old-sha' : 'new-template-sha' },
      }),
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].questions_stale, true);
});

test('courseHandler getAssignmentRepoInfo: questions_stale is false when questions branch tree SHA matches template HEAD tree SHA', async () => {
  const sha = 'same-sha-abc';
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getRef: async () => ({ object: { sha } }),
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].questions_stale, false);
});

test('courseHandler getAssignmentRepoInfo: questions_stale is null when template getRepo throws', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getRepo: async () => { throw new Error('not found'); },
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.repoInfo[0].questions_stale, null);
});

test('courseHandler getAssignmentRepoInfo: questions_stale is null when questions branch getRef fails', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getRef: async (owner, repo, ref) => {
        if (ref === 'heads/questions') throw new Error('branch not found');
        return { object: { sha: 'template-sha' } };
      },
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].questions_stale, null);
});

test('courseHandler getAssignmentRepoInfo: questions_stale is null when assignment has no template_repo', async () => {
  const assignment = { ...REPO_INFO_ASSIGNMENT, template_repo: null };
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].questions_stale, null);
});

test('courseHandler getAssignmentRepoInfo: commit_count is null and errors present when listCommits fails', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async () => { throw new Error('rate limited'); },
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  const info = get().body.repoInfo[0];
  assert.equal(info.commit_count, null);
  assert.ok(Array.isArray(info.errors));
  assert.ok(info.errors.some(e => e.includes('rate limited')));
});

test('courseHandler getAssignmentRepoInfo: skips people without repo_url', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => [
      { id: 10, name: 'Alice', github_user: 'alice', role: 'StudentEnrollment', accepted: 0, repo_url: null, pr_url: null },
      { id: 11, name: 'Bob', github_user: 'bob', role: 'StudentEnrollment', accepted: 1, repo_url: 'https://github.com/my-org/hw1-bob', pr_url: null },
    ],
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo.length, 1);
  assert.equal(get().body.repoInfo[0].github_user, 'bob');
});

test('courseHandler getAssignmentRepoInfo: skips people without github_user', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => [
      { id: 10, name: 'Alice', github_user: null, role: 'StudentEnrollment', accepted: 0, repo_url: 'https://github.com/my-org/hw1-alice', pr_url: null },
    ],
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo.length, 0);
});

test('courseHandler getAssignmentRepoInfo: returns error field for malformed repo_url', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => [
      { ...REPO_INFO_PEOPLE[0], repo_url: 'not-a-github-url' },
    ],
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.repoInfo[0].github_user, 'alice');
  assert.ok(get().body.repoInfo[0].error);
});

test('courseHandler getAssignmentRepoInfo: calls listCommits with student github_user as author', async () => {
  let capturedAuthor;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async (owner, repo, opts) => { capturedAuthor = opts?.author; return []; },
    }),
  });
  const { res } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(capturedAuthor, 'alice');
});

test('courseHandler getAssignmentRepoInfo: calls listCommits with owner and repo parsed from repo_url', async () => {
  let capturedOwner, capturedRepo;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async (owner, repo) => { capturedOwner = owner; capturedRepo = repo; return []; },
    }),
  });
  const { res } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(capturedOwner, 'my-org');
  assert.equal(capturedRepo, 'hw1-alice');
});

test('courseHandler getAssignmentRepoInfo: fetches template HEAD using course github_org and assignment template_repo', async () => {
  let repoOwner, repoName, refOwner, refRepo;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getRepo: async (owner, repo) => { repoOwner = owner; repoName = repo; return { default_branch: 'main' }; },
      getRef: async (owner, repo, ref) => {
        if (ref !== 'heads/questions') { refOwner = owner; refRepo = repo; }
        return { object: { sha: 'sha' } };
      },
    }),
  });
  const { res } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(repoOwner, 'my-org');
  assert.equal(repoName, 'hw1');
  assert.equal(refOwner, 'my-org');
  assert.equal(refRepo, 'hw1');
});

test('courseHandler getAssignmentRepoInfo: reports write access with no invite', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].access, 'write');
  assert.equal(get().body.repoInfo[0].invite, null);
});

test('courseHandler getAssignmentRepoInfo: reports a student stuck on an expired invite', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getCollaboratorPermission: async () => 'none',
      listRepoInvitations: async () => [{ id: 1, invitee: { login: 'ta' }, expired: false }, { id: 2, invitee: { login: 'Alice' }, expired: true }],
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].access, 'none');
  assert.equal(get().body.repoInfo[0].invite, 'expired');
});

test('courseHandler getAssignmentRepoInfo: access is null when the permission lookup fails, without blanking other info', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({ getCollaboratorPermission: async () => { throw new Error('boom'); } }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].access, null);
  assert.equal(get().body.repoInfo[0].commit_count, 2);
  assert.equal(get().body.repoInfo[0].errors, undefined);
});

test('courseHandler getAssignmentRepoInfo: latest_commit_at is null when no commits', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async () => [],
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].commit_count, 0);
  assert.equal(get().body.repoInfo[0].latest_commit_at, null);
});

test('courseHandler getAssignmentRepoInfo: returns info for multiple students', async () => {
  const people = [
    { id: 10, name: 'Alice', github_user: 'alice', role: 'StudentEnrollment', accepted: 1, repo_url: 'https://github.com/my-org/hw1-alice', pr_url: null },
    { id: 11, name: 'Bob', github_user: 'bob', role: 'StudentEnrollment', accepted: 1, repo_url: 'https://github.com/my-org/hw1-bob', pr_url: null },
  ];
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => people,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async (owner, repo, opts) => opts.author === 'alice' ? [
        { commit: { committer: { date: '2026-06-07T10:00:00Z' }, author: { date: '2026-06-07T10:00:00Z' } } },
      ] : [
        { commit: { committer: { date: '2026-06-05T08:00:00Z' }, author: { date: '2026-06-05T08:00:00Z' } } },
        { commit: { committer: { date: '2026-06-04T07:00:00Z' }, author: { date: '2026-06-04T07:00:00Z' } } },
      ],
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo.length, 2);
  const alice = get().body.repoInfo.find(r => r.github_user === 'alice');
  const bob = get().body.repoInfo.find(r => r.github_user === 'bob');
  assert.equal(alice.commit_count, 1);
  assert.equal(bob.commit_count, 2);
});

test('courseHandler getAssignmentRepoInfo: questions_stale is null when questions getCommit throws', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getCommit: async (owner, repo, sha) => {
        if (repo !== REPO_INFO_ASSIGNMENT.template_repo) throw new Error('getCommit failed');
        return { tree: { sha: `tree-${sha}` } };
      },
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.repoInfo[0].questions_stale, null);
});

// getAssignmentRepoInfo cache

test('courseHandler getAssignmentRepoInfo: response includes fetchedAt on first fetch', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  assert.ok(typeof get().body.fetchedAt === 'number');
  assert.equal(get().body.cached, undefined);
});

test('courseHandler getAssignmentRepoInfo: second call without force returns cached data without hitting GitHub', async () => {
  let listCommitsCalls = 0;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async (...args) => { listCommitsCalls++; return []; },
    }),
  });
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), makeRes().res);
  const callsAfterFirst = listCommitsCalls;

  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.cached, true);
  assert.ok(typeof get().body.fetchedAt === 'number');
  assert.equal(listCommitsCalls, callsAfterFirst);
});

test('courseHandler getAssignmentRepoInfo: force=true bypasses cache and calls GitHub again', async () => {
  let listCommitsCalls = 0;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async (...args) => { listCommitsCalls++; return []; },
    }),
  });
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), makeRes().res);
  const callsAfterFirst = listCommitsCalls;

  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info?force=true' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.cached, undefined);
  assert.ok(typeof get().body.fetchedAt === 'number');
  assert.ok(listCommitsCalls > callsAfterFirst);
});

test('courseHandler getAssignmentRepoInfo: force=true updates cache for subsequent calls', async () => {
  let listCommitsCalls = 0;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: () => REPO_INFO_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async (...args) => { listCommitsCalls++; return []; },
    }),
  });
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info?force=true' }), makeRes().res);
  const callsAfterForce = listCommitsCalls;

  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.cached, true);
  assert.equal(listCommitsCalls, callsAfterForce);
});

test('courseHandler getAssignmentRepoInfo: caches are independent per assignment id', async () => {
  let assignment5Calls = 0;
  let assignment6Calls = 0;
  const assignment6 = { ...REPO_INFO_ASSIGNMENT, id: 6 };
  const people6 = [{ ...REPO_INFO_PEOPLE[0], github_user: 'bob', repo_url: 'https://github.com/my-org/hw1-bob' }];
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? REPO_INFO_ASSIGNMENT : id === 6 ? assignment6 : null,
    getCourse: (id) => id === 1 ? REPO_INFO_COURSE : null,
    getAssignmentPeople: (id) => id === 5 ? REPO_INFO_PEOPLE : people6,
    githubClient: makeRepoInfoGithubClient({
      listCommits: async (owner, repo, opts) => {
        if (opts?.author === 'alice') assignment5Calls++;
        else if (opts?.author === 'bob') assignment6Calls++;
        return [];
      },
    }),
  });
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), makeRes().res);
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/6/repo-info' }), makeRes().res);

  // Second call for assignment 5 should be cached; assignment 6 should still hit GitHub
  const { res: res5, get: get5 } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res5);
  assert.equal(get5().body.cached, true);
  assert.equal(assignment5Calls, 1);

  const { res: res6, get: get6 } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/6/repo-info' }), res6);
  assert.equal(get6().body.cached, true);
  assert.equal(assignment6Calls, 1);
});

// getAssignmentDetail

test('courseHandler getAssignmentDetail: returns 403 for non-admin user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.getAssignmentDetail()(makeReq({ url: '/api/assignments/1', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler getAssignmentDetail: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.getAssignmentDetail()(makeReq({ url: '/api/assignments/abc' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler getAssignmentDetail: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null });
  const { res, get } = makeRes();
  await handler.getAssignmentDetail()(makeReq({ url: '/api/assignments/99' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

test('courseHandler getAssignmentDetail: returns 200 with assignment, course, and people', async () => {
  const course = { id: 1, github_org: 'my-org', canvas_course_id: null, name: 'CS 101', created_at: '2026-06-07' };
  const assignment = { id: 5, course_id: 1, template_repo: 'hw1', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
  const people = [
    { id: 10, name: 'Alice', canvas_user_id: '100', github_user: 'alice', role: 'StudentEnrollment', accepted: true, accepted_at: '2026-06-07' },
    { id: 11, name: 'Bob', canvas_user_id: '101', github_user: null, role: 'StudentEnrollment', accepted: false, accepted_at: null },
  ];
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getCourse: (id) => id === 1 ? course : null,
    getAssignmentPeople: (id) => id === 5 ? people : [],
  });
  const { res, get } = makeRes();
  await handler.getAssignmentDetail()(makeReq({ url: '/api/assignments/5' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.assignment, assignment);
  assert.deepEqual(get().body.course, course);
  assert.deepEqual(get().body.people, people);
});

test('courseHandler getAssignmentDetail: calls getAssignmentPeople with assignment id', async () => {
  const assignment = { id: 7, course_id: 1, template_repo: 'hw2', status: 'LOCKED', created_at: '2026-06-07 12:00:00' };
  const course = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07' };
  let calledWith;
  const handler = makeHandler({
    getAssignment: (id) => id === 7 ? assignment : null,
    getCourse: (id) => id === 1 ? course : null,
    getAssignmentPeople: (id) => { calledWith = id; return []; },
  });
  const { res } = makeRes();
  await handler.getAssignmentDetail()(makeReq({ url: '/api/assignments/7' }), res);
  assert.equal(calledWith, 7);
});

// updateStaleRepos

function makeUpdateStaleReposGithubClient(overrides = {}) {
  return {
    getRepo: async () => ({ default_branch: 'main' }),
    getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'q-sha' : 'tmpl-sha' } }),
    getCommit: async () => ({ tree: { sha: 'tmpl-tree-sha' } }),
    getTree: async () => ({ tree: [{ type: 'blob', path: 'README.md', mode: '100644', sha: 'blob-sha' }] }),
    getBlob: async () => ({ content: 'SGVsbG8=', encoding: 'base64' }),
    createBlob: async () => ({ sha: 'new-blob-sha' }),
    createTree: async () => ({ sha: 'new-tree-sha' }),
    createCommit: async () => ({ sha: 'new-commit-sha' }),
    updateRef: async () => ({}),
    mergeRepo: async () => ({ sha: 'merge-sha' }),
    listPullRequests: async () => [],
    createPullRequest: async () => ({ html_url: 'https://github.com/pr/1' }),
    ...overrides,
  };
}

const UPDATE_STALE_ASSIGNMENT = { id: 5, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
const UPDATE_STALE_COURSE = { id: 1, github_org: 'my-org', canvas_course_id: null, name: null, created_at: '2026-06-07' };
const UPDATE_STALE_PEOPLE = [
  { id: 10, name: 'Alice', canvas_user_id: '100', github_user: 'alice', role: 'StudentEnrollment', accepted: 1, repo_url: 'https://github.com/my-org/hw1-alice', pr_url: null },
];

async function seedRepoInfoCache(handler) {
  const { res } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
}

test('courseHandler updateStaleRepos: returns 403 for non-admin', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler updateStaleRepos: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null, githubClient: makeUpdateStaleReposGithubClient() });
  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/99/update-stale-repos' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

test('courseHandler updateStaleRepos: returns 503 when github not configured', async () => {
  const handler = makeHandler({ getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null });
  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 503);
  assert.equal(get().body.error, 'github not configured');
});

test('courseHandler updateStaleRepos: returns 400 when assignment has no template_repo', async () => {
  const noTemplate = { ...UPDATE_STALE_ASSIGNMENT, template_repo: null };
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? noTemplate : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    githubClient: makeUpdateStaleReposGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 400);
});

test('courseHandler updateStaleRepos: returns 400 when course has no github_org', async () => {
  const noOrg = { ...UPDATE_STALE_COURSE, github_org: null };
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? noOrg : null,
    githubClient: makeUpdateStaleReposGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 400);
});

test('courseHandler updateStaleRepos: returns 400 when repo info not cached', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: makeUpdateStaleReposGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 400);
  assert.ok(get().body.error.includes('refresh'));
});

test('courseHandler updateStaleRepos: returns 200 with zeros when no stale repos in cache', async () => {
  const githubClient = makeRepoInfoGithubClient({
    getRef: async () => ({ object: { sha: 'same-sha' } }),
    getCommit: async () => ({ tree: { sha: 'tree-same-sha' } }),
    listCommits: async () => [],
  });
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient,
  });
  await seedRepoInfoCache(handler);
  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.pushed, 0);
  assert.equal(get().body.autoMerged, 0);
  assert.deepEqual(get().body.failed, []);
});

test('courseHandler updateStaleRepos: pushes template and auto-merges when no conflict', async () => {
  const repoInfoClient = makeRepoInfoGithubClient({
    getRef: async (owner, repo, ref) => ({
      object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' },
    }),
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    listCommits: async () => [],
  });
  const updateClient = makeUpdateStaleReposGithubClient({
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' } }),
    mergeRepo: async () => ({ sha: 'merged-sha' }),
  });
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: repoInfoClient,
  });
  await seedRepoInfoCache(handler);
  handler._githubClient = updateClient;

  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.pushed, 1);
  assert.equal(get().body.autoMerged, 1);
  assert.deepEqual(get().body.failed, []);
});

test('courseHandler updateStaleRepos: creates PR when merge returns 409 and no existing PR', async () => {
  const repoInfoClient = makeRepoInfoGithubClient({
    getRef: async (owner, repo, ref) => ({
      object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' },
    }),
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    listCommits: async () => [],
  });
  let prCreated = false;
  const conflictErr = Object.assign(new Error('conflict'), { status: 409 });
  const updateClient = makeUpdateStaleReposGithubClient({
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' } }),
    mergeRepo: async () => { throw conflictErr; },
    listPullRequests: async () => [],
    createPullRequest: async () => { prCreated = true; return { html_url: 'https://github.com/pr/1' }; },
  });
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: repoInfoClient,
  });
  await seedRepoInfoCache(handler);
  handler._githubClient = updateClient;

  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.pushed, 1);
  assert.equal(get().body.autoMerged, 0);
  assert.equal(prCreated, true);
  assert.deepEqual(get().body.failed, []);
});

test('courseHandler updateStaleRepos: skips PR creation when one already exists', async () => {
  const repoInfoClient = makeRepoInfoGithubClient({
    getRef: async (owner, repo, ref) => ({
      object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' },
    }),
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    listCommits: async () => [],
  });
  let prCreated = false;
  const conflictErr = Object.assign(new Error('conflict'), { status: 409 });
  const updateClient = makeUpdateStaleReposGithubClient({
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' } }),
    mergeRepo: async () => { throw conflictErr; },
    listPullRequests: async () => [{ head: { ref: 'questions' }, base: { ref: 'main' } }],
    createPullRequest: async () => { prCreated = true; return {}; },
  });
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: repoInfoClient,
  });
  await seedRepoInfoCache(handler);
  handler._githubClient = updateClient;

  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(prCreated, false);
  assert.equal(get().body.pushed, 1);
  assert.deepEqual(get().body.failed, []);
});

test('courseHandler updateStaleRepos: invalidates repoInfoCache after update', async () => {
  const repoInfoClient = makeRepoInfoGithubClient({
    getRef: async (owner, repo, ref) => ({
      object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' },
    }),
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    listCommits: async () => [],
  });
  const updateClient = makeUpdateStaleReposGithubClient({
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' } }),
    listCommits: async () => [],
  });
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: repoInfoClient,
  });
  await seedRepoInfoCache(handler);

  const { res: preRes, get: preGet } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), preRes);
  assert.equal(preGet().body.cached, true);

  handler._githubClient = updateClient;
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), makeRes().res);

  handler._githubClient = repoInfoClient;
  const { res: postRes, get: postGet } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), postRes);
  assert.equal(postGet().body.cached, undefined);
});

test('courseHandler getAssignmentRepoInfo: questions_modified is true when questions head is a student commit', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'student-sha' : 'tmpl-sha' } }),
      getCommit: async (owner, repo, sha) => sha === 'student-sha'
        ? { tree: { sha: 'student-tree' }, parents: [{ sha: 'init-sha' }], message: 'Update Q1.java' }
        : { tree: { sha: 'tmpl-tree' }, parents: [] },
      listCommits: async () => [],
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].questions_modified, true);
});

test('courseHandler getAssignmentRepoInfo: questions_modified is false when questions head is a template update commit', async () => {
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: makeRepoInfoGithubClient({
      getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'q-sha' : 'tmpl-sha' } }),
      getCommit: async (owner, repo, sha) => sha === 'q-sha'
        ? { tree: { sha: 'old-tree' }, parents: [{ sha: 'init-sha' }], message: 'Push template update' }
        : { tree: { sha: 'tmpl-tree' }, parents: [] },
      listCommits: async () => [],
    }),
  });
  const { res, get } = makeRes();
  await handler.getAssignmentRepoInfo()(makeReq({ url: '/api/assignments/5/repo-info' }), res);
  assert.equal(get().body.repoInfo[0].questions_modified, false);
  assert.equal(get().body.repoInfo[0].questions_stale, true);
});

test('courseHandler updateStaleRepos: skips repos whose questions branch has student commits', async () => {
  let pushed = false;
  const client = makeRepoInfoGithubClient({
    getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'student-sha' : 'tmpl-sha' } }),
    getCommit: async (owner, repo, sha) => sha === 'student-sha'
      ? { tree: { sha: 'student-tree' }, parents: [{ sha: 'init-sha' }], message: 'Update Q1.java' }
      : { tree: { sha: 'tmpl-tree' }, parents: [] },
    listCommits: async () => [],
    updateRef: async () => { pushed = true; },
  });
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: client,
  });
  await seedRepoInfoCache(handler);
  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.pushed, 0);
  assert.equal(pushed, false);
});

test('courseHandler updateStaleRepos: refuses to overwrite a student commit made after repo info was cached', async () => {
  const repoInfoClient = makeRepoInfoGithubClient({
    getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'stale-sha' : 'tmpl-sha' } }),
    getCommit: async (owner, repo, sha) => ({ tree: { sha: sha === 'stale-sha' ? 'stale-tree' : 'tmpl-tree' } }),
    listCommits: async () => [],
  });
  let refUpdated = false;
  const updateClient = makeUpdateStaleReposGithubClient({
    getRef: async (owner, repo, ref) => ({ object: { sha: ref === 'heads/questions' ? 'student-sha' : 'tmpl-sha' } }),
    getCommit: async (owner, repo, sha) => sha === 'student-sha'
      ? { tree: { sha: 'student-tree' }, parents: [{ sha: 'stale-sha' }], message: 'Update Q1.java' }
      : { tree: { sha: 'tmpl-tree' }, parents: [] },
    updateRef: async () => { refUpdated = true; },
  });
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? UPDATE_STALE_ASSIGNMENT : null,
    getCourse: (id) => id === 1 ? UPDATE_STALE_COURSE : null,
    getAssignmentPeople: () => UPDATE_STALE_PEOPLE,
    githubClient: repoInfoClient,
  });
  await seedRepoInfoCache(handler);
  handler._githubClient = updateClient;

  const { res, get } = makeRes();
  await handler.updateStaleRepos()(makeReq({ method: 'POST', url: '/api/assignments/5/update-stale-repos' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(refUpdated, false);
  assert.equal(get().body.failed.length, 1);
  assert.match(get().body.failed[0].error, /non-template commits/);
});

// lockAssignment

const LOCK_ASSIGNMENT = { id: 5, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
const LOCK_PEOPLE = [
  { id: 10, name: 'Alice', canvas_user_id: '100', github_user: 'alice', role: 'StudentEnrollment', accepted: 1, repo_url: 'https://github.com/my-org/hw1-alice', pr_url: null },
  { id: 11, name: 'Bob', canvas_user_id: '101', github_user: 'bob', role: 'StudentEnrollment', accepted: 1, repo_url: 'https://github.com/my-org/hw1-bob', pr_url: null },
];

test('courseHandler lockAssignment: returns 403 for non-admin', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler lockAssignment: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock', username: null }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler lockAssignment: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/abc/lock' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler lockAssignment: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/99/lock' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

test('courseHandler lockAssignment: returns 422 when assignment is UNPUBLISHED', async () => {
  const assignment = { ...LOCK_ASSIGNMENT, status: 'UNPUBLISHED' };
  const handler = makeHandler({ getAssignment: (id) => id === 5 ? assignment : null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(get().statusCode, 422);
  assert.match(get().body.error, /PUBLISHED/);
});

test('courseHandler lockAssignment: returns 422 when assignment is LOCKED', async () => {
  const assignment = { ...LOCK_ASSIGNMENT, status: 'LOCKED' };
  const handler = makeHandler({ getAssignment: (id) => id === 5 ? assignment : null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(get().statusCode, 422);
});

test('courseHandler lockAssignment: returns 503 when github not configured', async () => {
  const handler = makeHandler({ getAssignment: (id) => id === 5 ? LOCK_ASSIGNMENT : null });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(get().statusCode, 503);
  assert.equal(get().body.error, 'github not configured');
});

test('courseHandler lockAssignment: returns locked:true with empty lists when no students have repos', async () => {
  const assignment = { ...LOCK_ASSIGNMENT };
  let updatedStatus;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => [],
    updateAssignment: ({ id, status }) => { updatedStatus = status; assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.locked, true);
  assert.deepEqual(get().body.succeeded, []);
  assert.deepEqual(get().body.failed, []);
  assert.equal(updatedStatus, 'LOCKED');
});

test('courseHandler lockAssignment: calls addCollaborator with pull permission for each student', async () => {
  const calls = [];
  const assignment = { ...LOCK_ASSIGNMENT };
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => LOCK_PEOPLE,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username, permission) => { calls.push({ owner, repo, username, permission }); },
    }),
  });
  const { res } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.permission === 'pull'));
  assert.ok(calls.some(c => c.username === 'alice' && c.owner === 'my-org' && c.repo === 'hw1-alice'));
  assert.ok(calls.some(c => c.username === 'bob' && c.owner === 'my-org' && c.repo === 'hw1-bob'));
});

test('courseHandler lockAssignment: returns locked:true and transitions assignment to LOCKED on full success', async () => {
  const assignment = { ...LOCK_ASSIGNMENT };
  let updatedStatus;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => LOCK_PEOPLE,
    updateAssignment: ({ id, status }) => { updatedStatus = status; assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.locked, true);
  assert.equal(get().body.succeeded.length, 2);
  assert.deepEqual(get().body.failed, []);
  assert.equal(updatedStatus, 'LOCKED');
});

test('courseHandler lockAssignment: returns locked:false and does not transition when any repo fails', async () => {
  const assignment = { ...LOCK_ASSIGNMENT };
  let updateCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => LOCK_PEOPLE,
    updateAssignment: () => { updateCalled = true; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username) => {
        if (username === 'bob') throw new Error('API error');
      },
    }),
  });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.locked, false);
  assert.equal(updateCalled, false);
  assert.equal(get().body.succeeded.length, 1);
  assert.equal(get().body.succeeded[0].github_user, 'alice');
  assert.equal(get().body.failed.length, 1);
  assert.equal(get().body.failed[0].github_user, 'bob');
  assert.ok(get().body.failed[0].error.includes('API error'));
});

test('courseHandler lockAssignment: skips people without repo_url', async () => {
  const calls = [];
  const assignment = { ...LOCK_ASSIGNMENT };
  const people = [{ ...LOCK_PEOPLE[0], repo_url: null }, { ...LOCK_PEOPLE[1] }];
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => people,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username) => { calls.push(username); },
    }),
  });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(get().body.locked, true);
  assert.deepEqual(calls, ['bob']);
});

test('courseHandler lockAssignment: skips people without github_user', async () => {
  const calls = [];
  const assignment = { ...LOCK_ASSIGNMENT };
  const people = [{ ...LOCK_PEOPLE[0], github_user: null }, { ...LOCK_PEOPLE[1] }];
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => people,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username) => { calls.push(username); },
    }),
  });
  const { res, get } = makeRes();
  await handler.lockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/lock' }), res);
  assert.equal(get().body.locked, true);
  assert.deepEqual(calls, ['bob']);
});

// unlockAssignment

test('courseHandler unlockAssignment: returns 403 for non-admin', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler unlockAssignment: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock', username: null }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler unlockAssignment: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/abc/unlock' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler unlockAssignment: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/99/unlock' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

test('courseHandler unlockAssignment: returns 422 when assignment is PUBLISHED', async () => {
  const assignment = { ...LOCK_ASSIGNMENT, status: 'PUBLISHED' };
  const handler = makeHandler({ getAssignment: (id) => id === 5 ? assignment : null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock' }), res);
  assert.equal(get().statusCode, 422);
  assert.match(get().body.error, /LOCKED/);
});

test('courseHandler unlockAssignment: returns 422 when assignment is UNPUBLISHED', async () => {
  const assignment = { ...LOCK_ASSIGNMENT, status: 'UNPUBLISHED' };
  const handler = makeHandler({ getAssignment: (id) => id === 5 ? assignment : null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock' }), res);
  assert.equal(get().statusCode, 422);
});

test('courseHandler unlockAssignment: returns 503 when github not configured', async () => {
  const assignment = { ...LOCK_ASSIGNMENT, status: 'LOCKED' };
  const handler = makeHandler({ getAssignment: (id) => id === 5 ? assignment : null });
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock' }), res);
  assert.equal(get().statusCode, 503);
  assert.equal(get().body.error, 'github not configured');
});

test('courseHandler unlockAssignment: returns unlocked:true with empty lists when no students have repos', async () => {
  const assignment = { ...LOCK_ASSIGNMENT, status: 'LOCKED' };
  let updatedStatus;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => [],
    updateAssignment: ({ id, status }) => { updatedStatus = status; assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.unlocked, true);
  assert.deepEqual(get().body.succeeded, []);
  assert.deepEqual(get().body.failed, []);
  assert.equal(updatedStatus, 'PUBLISHED');
});

test('courseHandler unlockAssignment: calls addCollaborator with push permission for each student', async () => {
  const calls = [];
  const assignment = { ...LOCK_ASSIGNMENT, status: 'LOCKED' };
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => LOCK_PEOPLE,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username, permission) => { calls.push({ username, permission }); },
    }),
  });
  const { res } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock' }), res);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.permission === 'push'));
  assert.ok(calls.some(c => c.username === 'alice'));
  assert.ok(calls.some(c => c.username === 'bob'));
});

test('courseHandler unlockAssignment: returns unlocked:true and transitions to PUBLISHED on full success', async () => {
  const assignment = { ...LOCK_ASSIGNMENT, status: 'LOCKED' };
  let updatedStatus;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => LOCK_PEOPLE,
    updateAssignment: ({ id, status }) => { updatedStatus = status; assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.unlocked, true);
  assert.equal(get().body.succeeded.length, 2);
  assert.deepEqual(get().body.failed, []);
  assert.equal(updatedStatus, 'PUBLISHED');
});

test('courseHandler unlockAssignment: returns unlocked:false and does not transition when any repo fails', async () => {
  const assignment = { ...LOCK_ASSIGNMENT, status: 'LOCKED' };
  let updateCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => LOCK_PEOPLE,
    updateAssignment: () => { updateCalled = true; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username) => {
        if (username === 'alice') throw new Error('forbidden');
      },
    }),
  });
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.unlocked, false);
  assert.equal(updateCalled, false);
  assert.equal(get().body.failed.length, 1);
  assert.equal(get().body.failed[0].github_user, 'alice');
  assert.ok(get().body.failed[0].error.includes('forbidden'));
  assert.equal(get().body.succeeded.length, 1);
  assert.equal(get().body.succeeded[0].github_user, 'bob');
});

test('courseHandler unlockAssignment: skips people without repo_url', async () => {
  const calls = [];
  const assignment = { ...LOCK_ASSIGNMENT, status: 'LOCKED' };
  const people = [{ ...LOCK_PEOPLE[0], repo_url: null }, { ...LOCK_PEOPLE[1] }];
  const handler = makeHandler({
    getAssignment: (id) => id === 5 ? assignment : null,
    getAssignmentPeople: () => people,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username) => { calls.push(username); },
    }),
  });
  const { res, get } = makeRes();
  await handler.unlockAssignment()(makeReq({ method: 'POST', url: '/api/assignments/5/unlock' }), res);
  assert.equal(get().body.unlocked, true);
  assert.deepEqual(calls, ['bob']);
});

// openSolution

const SOLUTION_ASSIGNMENT = { id: 6, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'LOCKED', created_at: '2026-06-07 12:00:00' };
const SOLUTION_COURSE = { id: 1, github_org: 'my-org', solution_github_user: 'prof', canvas_course_id: null, created_at: '2026-06-07 12:00:00' };
const SOLUTION_PEOPLE = [
  { id: 10, name: 'Alice', canvas_user_id: '100', github_user: 'alice', role: 'StudentEnrollment', accepted: 1, repo_url: 'https://github.com/my-org/hw1-alice', pr_url: null },
  { id: 11, name: 'Bob', canvas_user_id: '101', github_user: 'bob', role: 'StudentEnrollment', accepted: 1, repo_url: 'https://github.com/my-org/hw1-bob', pr_url: null },
];

test('courseHandler openSolution: returns 403 for non-admin', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler openSolution: returns 403 when no user', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution', username: null }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler openSolution: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/abc/open-solution' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid id');
});

test('courseHandler openSolution: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/99/open-solution' }), res);
  assert.equal(get().statusCode, 404);
  assert.equal(get().body.error, 'assignment not found');
});

test('courseHandler openSolution: returns 422 when assignment is PUBLISHED', async () => {
  const assignment = { ...SOLUTION_ASSIGNMENT, status: 'PUBLISHED' };
  const handler = makeHandler({ getAssignment: (id) => id === 6 ? assignment : null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().statusCode, 422);
  assert.match(get().body.error, /LOCKED/);
});

test('courseHandler openSolution: returns 422 when assignment is SOLUTION', async () => {
  const assignment = { ...SOLUTION_ASSIGNMENT, status: 'SOLUTION' };
  const handler = makeHandler({ getAssignment: (id) => id === 6 ? assignment : null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().statusCode, 422);
  assert.match(get().body.error, /LOCKED/);
});

test('courseHandler openSolution: returns 503 when github not configured', async () => {
  const assignment = { ...SOLUTION_ASSIGNMENT };
  const handler = makeHandler({ getAssignment: (id) => id === 6 ? assignment : null });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().statusCode, 503);
  assert.equal(get().body.error, 'github not configured');
});

test('courseHandler openSolution: calls addCollaborator on course github_org', async () => {
  const calls = [];
  const assignment = { ...SOLUTION_ASSIGNMENT };
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username, permission) => { calls.push({ owner, repo, username, permission }); },
    }),
  });
  const { res } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.ok(calls.every(c => c.owner === 'my-org' && c.repo === 'hw1-prof'));
});

test('courseHandler openSolution: returns 422 when solution_github_user not set', async () => {
  const assignment = { ...SOLUTION_ASSIGNMENT };
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE, solution_github_user: null } : null,
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().statusCode, 422);
  assert.match(get().body.error, /solution_github_user/);
});

test('courseHandler openSolution: returns 422 when repo_prefix not set', async () => {
  const assignment = { ...SOLUTION_ASSIGNMENT, repo_prefix: null };
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().statusCode, 422);
  assert.match(get().body.error, /repo_prefix/);
});

test('courseHandler openSolution: calls addCollaborator with read permission for each claimed student', async () => {
  const calls = [];
  const assignment = { ...SOLUTION_ASSIGNMENT };
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username, permission) => { calls.push({ owner, repo, username, permission }); },
    }),
  });
  const { res } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.owner === 'my-org' && c.repo === 'hw1-prof' && c.permission === 'read'));
  assert.ok(calls.some(c => c.username === 'alice'));
  assert.ok(calls.some(c => c.username === 'bob'));
});

test('courseHandler openSolution: returns opened:true and transitions to SOLUTION on full success', async () => {
  const assignment = { ...SOLUTION_ASSIGNMENT };
  let updatedStatus;
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: ({ id, status }) => { updatedStatus = status; assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.opened, true);
  assert.equal(get().body.succeeded.length, 2);
  assert.deepEqual(get().body.failed, []);
  assert.equal(updatedStatus, 'SOLUTION');
});

test('courseHandler openSolution: returns opened:false and does not transition when any student fails', async () => {
  const assignment = { ...SOLUTION_ASSIGNMENT };
  let updateCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: () => { updateCalled = true; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username) => {
        if (username === 'alice') throw new Error('forbidden');
      },
    }),
  });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.opened, false);
  assert.equal(updateCalled, false);
  assert.equal(get().body.failed.length, 1);
  assert.equal(get().body.failed[0].github_user, 'alice');
  assert.equal(get().body.succeeded.length, 1);
  assert.equal(get().body.succeeded[0].github_user, 'bob');
});

test('courseHandler openSolution: includes students without repo_url (claimed but no repo)', async () => {
  const calls = [];
  const assignment = { ...SOLUTION_ASSIGNMENT };
  const people = [{ ...SOLUTION_PEOPLE[0], repo_url: null }, { ...SOLUTION_PEOPLE[1] }];
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => people,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username) => { calls.push(username); },
    }),
  });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().body.opened, true);
  assert.deepEqual(calls.sort(), ['alice', 'bob']);
});

test('courseHandler openSolution: skips people without github_user', async () => {
  const calls = [];
  const assignment = { ...SOLUTION_ASSIGNMENT };
  const people = [{ ...SOLUTION_PEOPLE[0], github_user: null }, { ...SOLUTION_PEOPLE[1] }];
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => people,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      addCollaborator: async (owner, repo, username) => { calls.push(username); },
    }),
  });
  const { res, get } = makeRes();
  await handler.openSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/open-solution' }), res);
  assert.equal(get().body.opened, true);
  assert.deepEqual(calls, ['bob']);
});

// closeSolution

const CLOSE_SOLUTION_ASSIGNMENT = { id: 6, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'SOLUTION', created_at: '2026-06-07 12:00:00' };

test('courseHandler closeSolution: returns 403 for non-admin', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/close-solution', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('courseHandler closeSolution: returns 400 for non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/abc/close-solution' }), res);
  assert.equal(get().statusCode, 400);
});

test('courseHandler closeSolution: returns 404 when assignment not found', async () => {
  const handler = makeHandler({ getAssignment: () => null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/99/close-solution' }), res);
  assert.equal(get().statusCode, 404);
});

test('courseHandler closeSolution: returns 422 when assignment is LOCKED', async () => {
  const assignment = { ...CLOSE_SOLUTION_ASSIGNMENT, status: 'LOCKED' };
  const handler = makeHandler({ getAssignment: (id) => id === 6 ? assignment : null, githubClient: makeMockGithubClient() });
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/close-solution' }), res);
  assert.equal(get().statusCode, 422);
  assert.match(get().body.error, /SOLUTION/);
});

test('courseHandler closeSolution: returns 503 when github not configured', async () => {
  const assignment = { ...CLOSE_SOLUTION_ASSIGNMENT };
  const handler = makeHandler({ getAssignment: (id) => id === 6 ? assignment : null });
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/close-solution' }), res);
  assert.equal(get().statusCode, 503);
});

test('courseHandler closeSolution: calls removeCollaborator for each claimed student', async () => {
  const calls = [];
  const assignment = { ...CLOSE_SOLUTION_ASSIGNMENT };
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      removeCollaborator: async (owner, repo, username) => { calls.push({ owner, repo, username }); },
    }),
  });
  const { res } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/close-solution' }), res);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.owner === 'my-org' && c.repo === 'hw1-prof'));
  assert.ok(calls.some(c => c.username === 'alice'));
  assert.ok(calls.some(c => c.username === 'bob'));
});

test('courseHandler closeSolution: returns closed:true and transitions to LOCKED on full success', async () => {
  const assignment = { ...CLOSE_SOLUTION_ASSIGNMENT };
  let updatedStatus;
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: ({ id, status }) => { updatedStatus = status; assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient(),
  });
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/close-solution' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.closed, true);
  assert.equal(get().body.succeeded.length, 2);
  assert.deepEqual(get().body.failed, []);
  assert.equal(updatedStatus, 'LOCKED');
});

test('courseHandler closeSolution: returns closed:false and does not transition when any student fails', async () => {
  const assignment = { ...CLOSE_SOLUTION_ASSIGNMENT };
  let updateCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: () => { updateCalled = true; },
    githubClient: makeMockGithubClient({
      removeCollaborator: async (owner, repo, username) => {
        if (username === 'bob') throw new Error('not found');
      },
    }),
  });
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/close-solution' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.closed, false);
  assert.equal(updateCalled, false);
  assert.equal(get().body.failed[0].github_user, 'bob');
  assert.equal(get().body.succeeded[0].github_user, 'alice');
});

test('courseHandler closeSolution: cancels pending invitations for students', async () => {
  const deletedIds = [];
  const assignment = { ...CLOSE_SOLUTION_ASSIGNMENT };
  const invitations = [
    { id: 101, invitee: { login: 'alice' } },
    { id: 102, invitee: { login: 'bob' } },
    { id: 103, invitee: { login: 'other-user' } },
  ];
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: ({ id, status }) => { assignment.status = status; return { ...assignment }; },
    githubClient: makeMockGithubClient({
      listRepoInvitations: async () => invitations,
      deleteRepoInvitation: async (owner, repo, invId) => { deletedIds.push(invId); },
    }),
  });
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/close-solution' }), res);
  assert.equal(get().body.closed, true);
  assert.ok(deletedIds.includes(101));
  assert.ok(deletedIds.includes(102));
  assert.ok(!deletedIds.includes(103));
});

test('courseHandler closeSolution: returns closed:false when invite cleanup fails', async () => {
  const assignment = { ...CLOSE_SOLUTION_ASSIGNMENT };
  let updateCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, ...SOLUTION_COURSE } : null,
    getAssignmentPeople: () => SOLUTION_PEOPLE,
    updateAssignment: () => { updateCalled = true; },
    githubClient: makeMockGithubClient({
      listRepoInvitations: async () => { throw new Error('api error'); },
    }),
  });
  const { res, get } = makeRes();
  await handler.closeSolution()(makeReq({ method: 'POST', url: '/api/assignments/6/close-solution' }), res);
  assert.equal(get().body.closed, false);
  assert.equal(updateCalled, false);
  assert.ok(get().body.failed.some(f => f.error.includes('Invite cleanup')));
});

function makeCourse(overrides = {}) {
  return { id: 1, github_org: 'my-org', name: 'CS 101', collaborators: [], people_by_role: {}, created_at: '2026-06-07', ...overrides };
}

// addPerson

test('courseHandler addPerson: returns 403 for non-admin', async () => {
  const handler = makeHandler({ getCourse: () => makeCourse() });
  const { res, get } = makeRes();
  await handler.addPerson()(makeReq({ method: 'POST', username: 'other', url: '/api/courses/1/people', body: { github_user: 'alice-gh' } }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler addPerson: returns 404 when course not found', async () => {
  const handler = makeHandler({ getCourse: () => null });
  const { res, get } = makeRes();
  await handler.addPerson()(makeReq({ method: 'POST', url: '/api/courses/1/people', body: { github_user: 'alice-gh' } }), res);
  assert.equal(get().statusCode, 404);
});

test('courseHandler addPerson: returns 400 when github_user is missing', async () => {
  const handler = makeHandler({ getCourse: () => makeCourse() });
  const { res, get } = makeRes();
  await handler.addPerson()(makeReq({ method: 'POST', url: '/api/courses/1/people', body: { role: 'Student' } }), res);
  assert.equal(get().statusCode, 400);
  assert.ok(get().body.error.includes('github_user'));
});

test('courseHandler addPerson: returns 400 when github_user is blank', async () => {
  const handler = makeHandler({ getCourse: () => makeCourse() });
  const { res, get } = makeRes();
  await handler.addPerson()(makeReq({ method: 'POST', url: '/api/courses/1/people', body: { github_user: '  ' } }), res);
  assert.equal(get().statusCode, 400);
});

test('courseHandler addPerson: returns 201 with person on success', async () => {
  const newPerson = { id: 5, role: 'Student', github_user: 'alice-gh' };
  const handler = makeHandler({
    getCourse: () => makeCourse(),
    addCoursePerson: () => newPerson,
  });
  const { res, get } = makeRes();
  await handler.addPerson()(makeReq({ method: 'POST', url: '/api/courses/1/people', body: { github_user: 'alice-gh', role: 'Student' } }), res);
  assert.equal(get().statusCode, 201);
  assert.equal(get().body.person.github_user, 'alice-gh');
});

// removePerson

test('courseHandler removePerson: returns 403 for non-admin', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.removePerson()(makeReq({ method: 'DELETE', username: 'other', url: '/api/courses/1/people/5' }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler removePerson: returns 404 when person not found', async () => {
  const handler = makeHandler({
    removeCoursePerson: () => { const e = new Error('person not found'); e.code = 'NOT_FOUND'; throw e; },
  });
  const { res, get } = makeRes();
  await handler.removePerson()(makeReq({ method: 'DELETE', url: '/api/courses/1/people/5' }), res);
  assert.equal(get().statusCode, 404);
});

test('courseHandler removePerson: returns 204 on success', async () => {
  const handler = makeHandler({ removeCoursePerson: () => {} });
  const { res, get } = makeRes();
  await handler.removePerson()(makeReq({ method: 'DELETE', url: '/api/courses/1/people/5' }), res);
  assert.equal(get().statusCode, 204);
});

// Graders (roster role TA/Teacher)

function makeGraderHandler(overrides = {}) {
  const courses = [{ id: 1, github_org: 'org-1' }, { id: 2, github_org: 'org-2' }];
  const assignments = [{ id: 10, course_id: 1, status: 'UNPUBLISHED' }, { id: 20, course_id: 2, status: 'UNPUBLISHED' }];
  const roles = {
    'ta-user': [{ course_id: 1, role: 'TA' }, { course_id: 2, role: 'Student' }],
    'teacher-user': [{ course_id: 2, role: 'teacher' }],
  };
  return makeHandler({
    listCourses: () => courses,
    getCourse: id => courses.find(c => c.id === id) ?? null,
    listAssignments: id => assignments.filter(a => a.course_id === id),
    getAssignment: id => assignments.find(a => a.id === id) ?? null,
    listCourseRolesForUser: u => roles[u] ?? [],
    ...overrides,
  });
}

test('courseHandler graderCourses: admin gets every course', async () => {
  const { res, get } = makeRes();
  await makeGraderHandler().graderCourses()(makeReq({ url: '/api/grader-courses' }), res);
  assert.deepEqual(get().body, { isAdmin: true, courseIds: [1, 2] });
});

test('courseHandler graderCourses: only TA/Teacher roles count, case-insensitively', async () => {
  for (const [username, expected] of [['ta-user', [1]], ['teacher-user', [2]], ['nobody', []]]) {
    const { res, get } = makeRes();
    await makeGraderHandler().graderCourses()(makeReq({ url: '/api/grader-courses', username }), res);
    assert.deepEqual(get().body, { isAdmin: false, courseIds: expected }, username);
  }
});

test('courseHandler getOne: grader can read their course but not others', async () => {
  const handler = makeGraderHandler();
  let r = makeRes();
  await handler.getOne()(makeReq({ url: '/api/courses/1', username: 'ta-user' }), r.res);
  assert.equal(r.get().statusCode, 200);
  r = makeRes();
  await handler.getOne()(makeReq({ url: '/api/courses/2', username: 'ta-user' }), r.res);
  assert.equal(r.get().statusCode, 403);
});

test('courseHandler listAssignments: grader sees all assignments (incl. unpublished) in their course', async () => {
  const handler = makeGraderHandler({ listStudentAssignments: () => [] });
  let r = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'ta-user' }), r.res);
  assert.deepEqual(r.get().body.assignments.map(a => a.id), [10]);
  r = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/2/assignments', username: 'ta-user' }), r.res);
  assert.deepEqual(r.get().body.assignments, []);
});

test('courseHandler getAssignmentDetail: grader can read assignments in their course only', async () => {
  const handler = makeGraderHandler();
  let r = makeRes();
  await handler.getAssignmentDetail()(makeReq({ url: '/api/assignments/10', username: 'ta-user' }), r.res);
  assert.equal(r.get().statusCode, 200);
  r = makeRes();
  await handler.getAssignmentDetail()(makeReq({ url: '/api/assignments/20', username: 'ta-user' }), r.res);
  assert.equal(r.get().statusCode, 403);
  r = makeRes();
  await handler.getAssignmentDetail()(makeReq({ url: '/api/assignments/999', username: 'ta-user' }), r.res);
  assert.equal(r.get().statusCode, 403);
});

test('courseHandler: grader still cannot use admin-only endpoints', async () => {
  const handler = makeGraderHandler();
  const { res, get } = makeRes();
  await handler.listPeople()(makeReq({ url: '/api/courses/1/people', username: 'ta-user' }), res);
  assert.equal(get().statusCode, 403);
});

// resendInvites

const RESEND_PEOPLE = [
  { id: 10, github_user: 'has-write', repo_url: 'https://github.com/my-org/hw1-has-write' },
  { id: 11, github_user: 'pending', repo_url: 'https://github.com/my-org/hw1-pending' },
  { id: 12, github_user: 'expired', repo_url: 'https://github.com/my-org/hw1-expired' },
  { id: 13, github_user: 'declined', repo_url: 'https://github.com/my-org/hw1-declined' },
  { id: 14, github_user: 'not-accepted', repo_url: null },
];

function makeResendGithubClient(calls) {
  const invitesByRepo = {
    'hw1-pending': [{ id: 1, invitee: { login: 'pending' }, expired: false }],
    'hw1-expired': [{ id: 2, invitee: { login: 'expired' }, expired: true }, { id: 3, invitee: { login: 'ta' }, expired: true }],
  };
  return makeMockGithubClient({
    getCollaboratorPermission: async (owner, repo, user) => user === 'has-write' ? 'write' : 'none',
    listRepoInvitations: async (owner, repo) => invitesByRepo[repo] ?? [],
    deleteRepoInvitation: async (owner, repo, invId) => { calls.push(['delete', repo, invId]); },
    addCollaborator: async (owner, repo, user, permission) => { calls.push(['add', repo, user, permission]); },
  });
}

function makeResendHandler({ status = 'PUBLISHED', calls = [], githubClient } = {}) {
  return makeHandler({
    getAssignment: (id) => id === 5 ? { id: 5, course_id: 1, status } : null,
    getAssignmentPeople: () => RESEND_PEOPLE,
    getAssignmentWithCourse: () => ({ solution_github_user: 'solver' }),
    githubClient: githubClient ?? makeResendGithubClient(calls),
  });
}

test('courseHandler resendInvites: returns 403 for non-admin user', async () => {
  const { res, get } = makeRes();
  await makeResendHandler().resendInvites()(makeReq({ method: 'POST', url: '/api/assignments/5/resend-invites', username: 'student' }), res);
  assert.equal(get().statusCode, 403);
});

test('courseHandler resendInvites: returns 422 for an unpublished assignment', async () => {
  const { res, get } = makeRes();
  await makeResendHandler({ status: 'UNPUBLISHED' }).resendInvites()(makeReq({ method: 'POST', url: '/api/assignments/5/resend-invites' }), res);
  assert.equal(get().statusCode, 422);
});

test('courseHandler resendInvites: replaces expired invites and re-invites declined students, leaving others alone', async () => {
  const calls = [];
  const { res, get } = makeRes();
  await makeResendHandler({ calls }).resendInvites()(makeReq({ method: 'POST', url: '/api/assignments/5/resend-invites' }), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.resent.map(r => r.github_user).sort(), ['declined', 'expired']);
  assert.deepEqual(get().body.failed, []);
  assert.deepEqual(calls.filter(c => c[0] === 'delete'), [['delete', 'hw1-expired', 2]]);
  assert.deepEqual(calls.filter(c => c[0] === 'add').sort(), [
    ['add', 'hw1-declined', 'declined', 'push'],
    ['add', 'hw1-expired', 'expired', 'push'],
  ]);
  // the expired invite must be gone before the new one is sent
  assert.ok(calls.findIndex(c => c[0] === 'delete') < calls.findIndex(c => c[1] === 'hw1-expired' && c[0] === 'add'));
});

test('courseHandler resendInvites: invites with read permission once the assignment is locked', async () => {
  const calls = [];
  const { res } = makeRes();
  await makeResendHandler({ status: 'LOCKED', calls }).resendInvites()(makeReq({ method: 'POST', url: '/api/assignments/5/resend-invites' }), res);
  assert.ok(calls.filter(c => c[0] === 'add').every(c => c[3] === 'pull'));
});

test('courseHandler resendInvites: reports per-student failures and clears the repo-info cache', async () => {
  const calls = [];
  const githubClient = makeResendGithubClient(calls);
  githubClient.addCollaborator = async (owner, repo, user) => { if (user === 'declined') throw new Error('GitHub API 422'); };
  const handler = makeResendHandler({ githubClient });
  handler._repoInfoCache.set(5, { data: [], fetchedAt: 0 });
  const { res, get } = makeRes();
  await handler.resendInvites()(makeReq({ method: 'POST', url: '/api/assignments/5/resend-invites' }), res);
  assert.deepEqual(get().body.resent, [{ github_user: 'expired' }]);
  assert.deepEqual(get().body.failed, [{ github_user: 'declined', error: 'GitHub API 422' }]);
  assert.equal(handler._repoInfoCache.has(5), false);
});

// resendExpiredInvites (scheduled sweep)

function makeSweepHandler({ assignments, calls = [], githubClient } = {}) {
  return makeHandler({
    listCourses: () => [{ id: 1 }, { id: 2 }],
    listAssignments: (courseId) => assignments.filter(a => a.course_id === courseId),
    getAssignmentPeople: () => RESEND_PEOPLE,
    getAssignmentWithCourse: () => ({ solution_github_user: 'solver' }),
    githubClient: githubClient ?? makeResendGithubClient(calls),
  });
}

test('courseHandler resendExpiredInvites: replaces only expired invites, leaving declined students alone', async () => {
  const calls = [];
  const handler = makeSweepHandler({ calls, assignments: [{ id: 5, course_id: 1, status: 'PUBLISHED' }] });
  const summary = await handler.resendExpiredInvites();
  assert.deepEqual(summary, [{ assignment_id: 5, resent: [{ github_user: 'expired' }], failed: [] }]);
  assert.deepEqual(calls, [['delete', 'hw1-expired', 2], ['add', 'hw1-expired', 'expired', 'push']]);
});

test('courseHandler resendExpiredInvites: sweeps every course, skipping assignments that are not PUBLISHED', async () => {
  const calls = [];
  const handler = makeSweepHandler({ calls, assignments: [
    { id: 4, course_id: 1, status: 'UNPUBLISHED' },
    { id: 5, course_id: 1, status: 'PREVIEW' },
    { id: 6, course_id: 2, status: 'LOCKED' },
    { id: 7, course_id: 2, status: 'PUBLISHED' },
  ] });
  const summary = await handler.resendExpiredInvites();
  assert.deepEqual(summary.map(s => s.assignment_id), [7]);
  assert.deepEqual(calls.filter(c => c[0] === 'add'), [['add', 'hw1-expired', 'expired', 'push']]);
});

test('courseHandler resendExpiredInvites: reports failures and keeps going', async () => {
  const calls = [];
  const githubClient = makeResendGithubClient(calls);
  const addCollaborator = githubClient.addCollaborator;
  githubClient.addCollaborator = async (...args) => {
    if (calls.length === 1) { calls.push(['fail']); throw new Error('GitHub API 422'); }
    return addCollaborator(...args);
  };
  const handler = makeSweepHandler({ githubClient, assignments: [
    { id: 5, course_id: 1, status: 'PUBLISHED' },
    { id: 6, course_id: 2, status: 'PUBLISHED' },
  ] });
  const summary = await handler.resendExpiredInvites();
  assert.deepEqual(summary, [
    { assignment_id: 5, resent: [], failed: [{ github_user: 'expired', error: 'GitHub API 422' }] },
    { assignment_id: 6, resent: [{ github_user: 'expired' }], failed: [] },
  ]);
});

test('courseHandler resendExpiredInvites: does nothing without a GitHub client', async () => {
  const handler = makeHandler({ listCourses: () => { throw new Error('should not be called'); } });
  assert.deepEqual(await handler.resendExpiredInvites(), []);
});

// org membership: one invite per course instead of one per repo

function orgClient({ base = 'none', membership = null, calls = [], ...overrides } = {}) {
  return makeMockGithubClient({
    getOrg: async (org) => { calls.push(['getOrg', org]); return { default_repository_permission: base }; },
    getOrgMembership: async (org, user) => { calls.push(['membership', org, user]); return membership; },
    inviteToOrg: async (org, user) => { calls.push(['inviteToOrg', org, user]); return { state: 'pending' }; },
    ...overrides,
  });
}

async function addPerson(githubClient, body) {
  const handler = makeHandler({
    getCourse: () => ({ id: 1, github_org: 'my-org', collaborators: [] }),
    addCoursePerson: () => ({ id: 5, ...body }),
    githubClient,
  });
  const { res, get } = makeRes();
  await handler.addPerson()(makeReq({ method: 'POST', url: '/api/courses/1/people', body }), res);
  return get();
}

test('courseHandler addPerson: invites a new student to the course org', async () => {
  const calls = [];
  const out = await addPerson(orgClient({ calls }), { github_user: 'alice', role: 'Student' });
  assert.equal(out.statusCode, 201);
  assert.equal(out.body.orgMembership, 'pending');
  assert.deepEqual(calls.at(-1), ['inviteToOrg', 'my-org', 'alice']);
});

test('courseHandler addPerson: treats an empty role as a student', async () => {
  const calls = [];
  const out = await addPerson(orgClient({ calls }), { github_user: 'alice' });
  assert.equal(out.body.orgMembership, 'pending');
  assert.ok(calls.some(c => c[0] === 'inviteToOrg'));
});

test('courseHandler addPerson: does not invite TAs or teachers to the org', async () => {
  for (const role of ['TA', 'Teacher']) {
    const calls = [];
    const out = await addPerson(orgClient({ calls }), { github_user: 'tara', role });
    assert.equal(out.body.orgMembership, 'skipped');
    assert.deepEqual(calls, []);
  }
});

test('courseHandler addPerson: leaves existing org members and pending invitees alone', async () => {
  for (const state of ['active', 'pending']) {
    const calls = [];
    const out = await addPerson(orgClient({ calls, membership: { state, role: 'admin' } }), { github_user: 'alice', role: 'Student' });
    assert.equal(out.body.orgMembership, state);
    assert.ok(!calls.some(c => c[0] === 'inviteToOrg'));
  }
});

test('courseHandler addPerson: skips the org invite when members could read every repo', async () => {
  const calls = [];
  const out = await addPerson(orgClient({ calls, base: 'read' }), { github_user: 'alice', role: 'Student' });
  assert.equal(out.body.orgMembership, 'skipped');
  assert.deepEqual(calls.map(c => c[0]), ['getOrg']);
});

test('courseHandler addPerson: still adds the person when the org invite fails', async () => {
  const out = await addPerson(orgClient({ inviteToOrg: async () => { throw new Error('403 needs admin:org'); } }), { github_user: 'alice', role: 'Student' });
  assert.equal(out.statusCode, 201);
  assert.equal(out.body.orgMembership, 'skipped');
});

test('courseHandler addPerson: reports skipped without a GitHub client', async () => {
  const out = await addPerson(null, { github_user: 'alice', role: 'Student' });
  assert.equal(out.statusCode, 201);
  assert.equal(out.body.orgMembership, 'skipped');
});

function makeAcceptOrgHandler(githubClient) {
  const assignment = { id: 6, course_id: 1, template_repo: 'hw1', repo_prefix: 'cs101-hw1', status: 'PUBLISHED' };
  return makeHandler({
    getAssignment: (id) => id === 6 ? assignment : null,
    getAssignmentWithCourse: (id) => id === 6 ? { ...assignment, github_org: 'myorg' } : null,
    getCourse: () => ({ id: 1, github_org: 'myorg', collaborators: [] }),
    githubClient,
  });
}

test('courseHandler acceptAssignment: invites a non-member to the org before adding them to the repo', async () => {
  const calls = [];
  const handler = makeAcceptOrgHandler(orgClient({
    calls,
    addCollaborator: async (owner, repo, user) => { calls.push(['add', repo, user]); },
  }));
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/6/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  const invited = calls.findIndex(c => c[0] === 'inviteToOrg');
  const added = calls.findIndex(c => c[0] === 'add');
  assert.ok(invited !== -1 && added > invited);
});

test('courseHandler acceptAssignment: an org member is added to the repo with no org invite', async () => {
  const calls = [];
  const handler = makeAcceptOrgHandler(orgClient({
    calls,
    membership: { state: 'active' },
    addCollaborator: async (owner, repo, user) => { calls.push(['add', repo, user]); },
  }));
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/6/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.ok(!calls.some(c => c[0] === 'inviteToOrg'));
  assert.ok(calls.some(c => c[0] === 'add' && c[2] === 'student'));
});

test('courseHandler acceptAssignment: a failing org lookup does not block provisioning', async () => {
  const handler = makeAcceptOrgHandler(orgClient({ getOrg: async () => { throw new Error('403'); } }));
  const { res, get } = makeRes();
  await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/6/accept', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.repoUrl, 'https://github.com/myorg/cs101-hw1-student');
});

function makeStudentListHandler(githubClient) {
  return makeHandler({
    getCourse: (id) => id === 1 ? { id: 1, github_org: 'my-org', name: null } : null,
    listStudentAssignments: () => [{ id: 2, course_id: 1, status: 'PUBLISHED', accepted: true, repo_url: 'https://github.com/my-org/hw1-student' }],
    githubClient,
  });
}

test('courseHandler listAssignments: student view links a pending org invitation', async () => {
  const handler = makeStudentListHandler(orgClient({ membership: { state: 'pending' } }));
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.deepEqual(get().body.orgInvite, { org: 'my-org', url: 'https://github.com/orgs/my-org/invitation' });
});

test('courseHandler listAssignments: student view has no org invitation for members or unsafe orgs', async () => {
  for (const client of [orgClient({ membership: { state: 'active' } }), orgClient({ base: 'read', membership: { state: 'pending' } })]) {
    const { res, get } = makeRes();
    await makeStudentListHandler(client).listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
    assert.equal(get().body.orgInvite, null);
  }
});

test('courseHandler listAssignments: an org member\'s leftover repo invite becomes direct access', async () => {
  const calls = [];
  const handler = makeStudentListHandler(orgClient({
    membership: { state: 'active' },
    listRepoInvitations: async () => [{ id: 9, invitee: { login: 'student' }, expired: false }],
    deleteRepoInvitation: async (owner, repo, id) => { calls.push(['delete', repo, id]); },
    addCollaborator: async (owner, repo, user, permission) => { calls.push(['add', repo, user, permission]); },
  }));
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.deepEqual(calls, [['delete', 'hw1-student', 9], ['add', 'hw1-student', 'student', 'push']]);
  assert.equal(get().body.assignments[0].invite, undefined);
});

test('courseHandler listAssignments: keeps the repo invite when converting it fails', async () => {
  const handler = makeStudentListHandler(orgClient({
    membership: { state: 'active' },
    listRepoInvitations: async () => [{ id: 9, invitee: { login: 'student' }, expired: false }],
    addCollaborator: async () => { throw new Error('boom'); },
  }));
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.equal(get().body.assignments[0].invite.expired, false);
});

test('courseHandler listAssignments: student view still loads when the membership lookup fails', async () => {
  const handler = makeStudentListHandler(orgClient({ getOrgMembership: async () => { throw new Error('rate limited'); } }));
  const { res, get } = makeRes();
  await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username: 'student' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.orgInvite, null);
});

test('courseHandler resendInvites: adds org members directly instead of re-inviting them', async () => {
  const calls = [];
  const githubClient = makeResendGithubClient(calls);
  githubClient.getOrgMembership = async (org, user) => (user === 'pending' || user === 'declined' ? { state: 'active' } : null);
  const { res, get } = makeRes();
  await makeResendHandler({ githubClient }).resendInvites()(makeReq({ method: 'POST', url: '/api/assignments/5/resend-invites' }), res);
  // pending's live invite is replaced by direct access; declined gets access with no invite
  assert.ok(calls.some(c => c[0] === 'delete' && c[1] === 'hw1-pending' && c[2] === 1));
  assert.ok(calls.some(c => c[0] === 'add' && c[1] === 'hw1-pending' && c[2] === 'pending'));
  assert.ok(calls.some(c => c[0] === 'add' && c[1] === 'hw1-declined' && c[2] === 'declined'));
  const direct = get().body.resent.filter(r => r.direct).map(r => r.github_user).sort();
  assert.deepEqual(direct, ['declined', 'pending']);
});

test('courseHandler resendExpiredInvites: the sweep converts members holding an invite but leaves invite-free students alone', async () => {
  const calls = [];
  const githubClient = makeResendGithubClient(calls);
  githubClient.getOrgMembership = async () => ({ state: 'active' });
  const handler = makeHandler({
    listCourses: () => [{ id: 1, github_org: 'my-org' }],
    listAssignments: () => [{ id: 5, course_id: 1, status: 'PUBLISHED' }],
    getAssignmentPeople: () => RESEND_PEOPLE,
    getAssignmentWithCourse: () => ({ solution_github_user: 'solver' }),
    githubClient,
  });
  await handler.resendExpiredInvites();
  assert.ok(calls.some(c => c[0] === 'add' && c[2] === 'pending'));
  assert.ok(!calls.some(c => c[0] === 'add' && c[2] === 'declined'));
});

test('courseHandler getOrgPolicy: reports whether the org is safe for org invites', async () => {
  for (const [base, ok] of [['none', true], ['read', false]]) {
    const handler = makeHandler({ getCourse: () => ({ id: 1, github_org: 'my-org' }), githubClient: orgClient({ base }) });
    const { res, get } = makeRes();
    await handler.getOrgPolicy()(makeReq({ url: '/api/courses/1/org-policy' }), res);
    assert.equal(get().statusCode, 200);
    assert.deepEqual(get().body.orgPolicy, { baseRepoPermission: base, ok });
  }
});

test('courseHandler getOrgPolicy: admin only', async () => {
  const handler = makeHandler({ getCourse: () => ({ id: 1, github_org: 'my-org' }), githubClient: orgClient() });
  const { res, get } = makeRes();
  await handler.getOrgPolicy()(makeReq({ url: '/api/courses/1/org-policy', username: 'student' }), res);
  assert.equal(get().statusCode, 403);
});

// bulk add

async function bulkAdd(body, { githubClient = orgClient(), roster = [], username = ADMIN } = {}) {
  const added = [];
  const handler = makeHandler({
    getCourse: (id) => (id === 1 ? { id: 1, github_org: 'my-org', collaborators: [] } : null),
    getCoursePeople: () => roster,
    addCoursePerson: (p) => { added.push(p); return { id: added.length, ...p }; },
    githubClient,
  });
  const { res, get } = makeRes();
  await handler.bulkAddPeople()(makeReq({ method: 'POST', url: '/api/courses/1/people/bulk', body, username }), res);
  return { ...get(), added };
}

test('courseHandler bulkAddPeople: adds each person and invites only students to the org', async () => {
  const calls = [];
  const out = await bulkAdd({ people: [
    { github_user: 'alice', role: 'Student' },
    { github_user: '@bob', role: null },
    { github_user: 'tara', role: 'TA' },
  ] }, { githubClient: orgClient({ calls }) });
  assert.equal(out.statusCode, 200);
  assert.deepEqual(out.body.results, [
    { github_user: 'alice', role: 'Student', status: 'added', orgMembership: 'pending' },
    { github_user: 'bob', role: null, status: 'added', orgMembership: 'pending' },
    { github_user: 'tara', role: 'TA', status: 'added', orgMembership: 'skipped' },
  ]);
  assert.deepEqual(out.added, [
    { course_id: 1, github_user: 'alice', role: 'Student' },
    { course_id: 1, github_user: 'bob', role: null },
    { course_id: 1, github_user: 'tara', role: 'TA' },
  ]);
  assert.deepEqual(calls.filter(c => c[0] === 'inviteToOrg').map(c => c[2]).sort(), ['alice', 'bob']);
});

test('courseHandler bulkAddPeople: matches the roster case-insensitively and reports role changes', async () => {
  const roster = [{ id: 1, github_user: 'Alice', role: 'Student' }, { id: 2, github_user: 'tara', role: 'Student' }];
  const out = await bulkAdd({ people: [
    { github_user: 'alice', role: 'Student' },
    { github_user: 'TARA', role: 'TA' },
  ] }, { roster });
  assert.deepEqual(out.body.results.map(r => [r.github_user, r.status]), [['Alice', 'unchanged'], ['tara', 'updated']]);
  assert.deepEqual(out.added.map(p => p.github_user), ['Alice', 'tara']);
});

test('courseHandler bulkAddPeople: reports invalid and repeated entries without adding them', async () => {
  const out = await bulkAdd({ people: [
    { github_user: 'alice' },
    { github_user: 'ALICE' },
    { github_user: 'not valid' },
    { github_user: '-dash' },
    { github_user: 'x'.repeat(40) },
    { github_user: 42 },
  ] });
  assert.deepEqual(out.body.results.map(r => r.status), ['added', 'duplicate', 'invalid', 'invalid', 'invalid', 'invalid']);
  assert.equal(out.added.length, 1);
});

test('courseHandler bulkAddPeople: still adds people when org invites fail', async () => {
  const out = await bulkAdd({ people: [{ github_user: 'alice', role: 'Student' }] }, {
    githubClient: orgClient({ inviteToOrg: async () => { throw new Error('403'); } }),
  });
  assert.equal(out.body.results[0].status, 'added');
  assert.equal(out.body.results[0].orgMembership, 'skipped');
});

test('courseHandler bulkAddPeople: rejects non-admins, bad bodies and unknown courses', async () => {
  assert.equal((await bulkAdd({ people: [{ github_user: 'a' }] }, { username: 'student' })).statusCode, 403);
  assert.equal((await bulkAdd({ people: [] })).statusCode, 400);
  assert.equal((await bulkAdd({ nope: 1 })).statusCode, 400);
  assert.equal((await bulkAdd('not json')).statusCode, 400);
  assert.equal((await bulkAdd({ people: Array.from({ length: 501 }, (_, i) => ({ github_user: `u${i}` })) })).statusCode, 400);
  const handler = makeHandler({ getCourse: () => null });
  const { res, get } = makeRes();
  await handler.bulkAddPeople()(makeReq({ method: 'POST', url: '/api/courses/9/people/bulk', body: { people: [{ github_user: 'a' }] } }), res);
  assert.equal(get().statusCode, 404);
});

// Canvas course in the course settings

test('POST /api/courses: saves a Canvas course given as a link', async () => {
  const saved = [];
  const handler = makeHandler({ setCanvasCourseId: (args) => saved.push(args) });
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: 'my-org', canvas_course_id: 'https://canvas.example.edu/courses/4242/gradebook' } }), res);
  assert.equal(get().statusCode, 201);
  assert.deepEqual(saved, [{ course_id: 1, canvas_course_id: '4242' }]);
});

test('POST /api/courses: rejects a Canvas course that is neither a link nor an id, creating nothing', async () => {
  const saved = [];
  const handler = makeHandler({ setCanvasCourseId: (args) => saved.push(args) });
  const { res, get } = makeRes();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: 'my-org', canvas_course_id: 'CSE 123' } }), res);
  assert.equal(get().statusCode, 400);
  assert.match(get().body.error, /canvas_course_id/);
  const list = makeRes();
  await handler.list()(makeReq(), list.res);
  assert.deepEqual(list.get().body.courses, []);
  assert.deepEqual(saved, []);
});

test('PATCH /api/courses/:id: sets, clears or keeps the Canvas course', async () => {
  const saved = [];
  const handler = makeHandler({ setCanvasCourseId: (args) => saved.push(args) });
  await handler.create()(makeReq({ method: 'POST', body: { github_org: 'my-org' } }), makeRes().res);
  const patch = async (body) => {
    const { res, get } = makeRes();
    await handler.update()(makeReq({ method: 'PATCH', url: '/api/courses/1', body }), res);
    return get();
  };
  assert.equal((await patch({ canvas_course_id: ' 777 ' })).statusCode, 200);
  assert.equal((await patch({ canvas_course_id: '' })).statusCode, 200);
  assert.equal((await patch({ solution_github_user: 'solver' })).statusCode, 200);
  assert.deepEqual(saved, [{ course_id: 1, canvas_course_id: '777' }, { course_id: 1, canvas_course_id: null }]);
  assert.equal((await patch({ canvas_course_id: 'nope' })).statusCode, 400);
  assert.equal(saved.length, 2);
});

// archive / unarchive

test('courseHandler archiveCourse: returns 403 for a non-admin and leaves the course alone', async () => {
  let called = false;
  const handler = makeHandler({ setCourseArchived: () => { called = true; } });
  const { res, get } = makeRes();
  await handler.archiveCourse()(makeReq({ method: 'POST', url: '/api/courses/1/archive', username: 'other' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(called, false);
});

test('courseHandler archiveCourse: returns 400 for a non-integer id', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.archiveCourse()(makeReq({ method: 'POST', url: '/api/courses/abc/archive' }), res);
  assert.equal(get().statusCode, 400);
});

test('courseHandler archiveCourse: returns 404 when the course does not exist', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.archiveCourse()(makeReq({ method: 'POST', url: '/api/courses/99/archive' }), res);
  assert.equal(get().statusCode, 404);
});

test('courseHandler archiveCourse / unarchiveCourse: set and clear archived_at and return the course', async () => {
  const handler = makeHandler();
  await handler.create()(makeReq({ method: 'POST', body: { github_org: 'my-org' } }), makeRes().res);
  const archived = makeRes();
  await handler.archiveCourse()(makeReq({ method: 'POST', url: '/api/courses/1/archive' }), archived.res);
  assert.equal(archived.get().statusCode, 200);
  assert.equal(archived.get().body.course.archived_at, '2026-12-22 12:00:00');
  const restored = makeRes();
  await handler.unarchiveCourse()(makeReq({ method: 'POST', url: '/api/courses/1/unarchive' }), restored.res);
  assert.equal(restored.get().statusCode, 200);
  assert.equal(restored.get().body.course.archived_at, null);
});

test('courseHandler list: archived courses are hidden from students and the solution user, but not admins', async () => {
  const handler = makeHandler({
    listCourses: () => [
      { id: 1, github_org: 'org-1', solution_github_user: null, archived_at: null },
      { id: 2, github_org: 'org-2', solution_github_user: 'sol', archived_at: '2026-12-22 12:00:00' },
    ],
    listCourseRolesForUser: () => [{ course_id: 1, role: 'Student' }, { course_id: 2, role: 'Student' }],
  });
  const student = makeRes();
  await handler.list()(makeReq({ username: 'alice' }), student.res);
  assert.deepEqual(student.get().body.courses.map(c => c.id), [1]);
  const sol = makeRes();
  await handler.list()(makeReq({ username: 'sol' }), sol.res);
  assert.deepEqual(sol.get().body.courses.map(c => c.id), [1]);
  const admin = makeRes();
  await handler.list()(makeReq(), admin.res);
  assert.deepEqual(admin.get().body.courses.map(c => c.id), [1, 2]);
});

test('courseHandler listAssignments: returns 403 to a student in an archived course', async () => {
  const handler = makeHandler({
    getCourse: (id) => id === 1 ? { id: 1, github_org: 'org-1', solution_github_user: 'sol', archived_at: '2026-12-22 12:00:00' } : null,
    listCourseRolesForUser: () => [{ course_id: 1, role: 'Student' }],
  });
  for (const username of ['alice', 'sol']) {
    const { res, get } = makeRes();
    await handler.listAssignments()(makeReq({ url: '/api/courses/1/assignments', username }), res);
    assert.equal(get().statusCode, 403, username);
  }
});

test('courseHandler acceptAssignment: returns 403 in an archived course, without provisioning', async () => {
  const assignment = { id: 1, course_id: 1, template_repo: 'hw1', repo_prefix: 'hw1', status: 'PUBLISHED', created_at: '2026-06-07 12:00:00' };
  let acceptCalled = false;
  const handler = makeHandler({
    getAssignment: (id) => id === 1 ? assignment : null,
    getAssignmentWithCourse: () => ({ ...assignment, github_org: 'my-org', solution_github_user: 'sol', archived_at: '2026-12-22 12:00:00' }),
    listCourseRolesForUser: () => [{ course_id: 1, role: 'Student' }],
    acceptAssignment: () => { acceptCalled = true; },
  });
  for (const username of ['alice', 'sol']) {
    const { res, get } = makeRes();
    await handler.acceptAssignment()(makeReq({ method: 'POST', url: '/api/assignments/1/accept', username }), res);
    assert.equal(get().statusCode, 403, username);
  }
  assert.equal(acceptCalled, false);
});

test('courseHandler graderCourses: admins still get archived courses', async () => {
  const handler = makeHandler({
    listCourses: () => [{ id: 1, archived_at: null }, { id: 2, archived_at: '2026-12-22 12:00:00' }],
  });
  const { res, get } = makeRes();
  await handler.graderCourses()(makeReq({ url: '/api/grader-courses' }), res);
  assert.deepEqual(get().body.courseIds, [1, 2]);
});

test('courseHandler resendExpiredInvites: skips archived courses', async () => {
  const listed = [];
  const handler = makeHandler({
    listCourses: () => [{ id: 1, archived_at: null }, { id: 2, archived_at: '2026-12-22 12:00:00' }],
    listAssignments: (courseId) => { listed.push(courseId); return []; },
    githubClient: makeMockGithubClient(),
  });
  await handler.resendExpiredInvites();
  assert.deepEqual(listed, [1]);
});
