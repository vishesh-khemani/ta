import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { GradesHandler, githubLoginFrom } from '../server/handlers/api/gradesHandler.mjs';

const ADMIN = 'admin-user';

function makeReq(url, { user = ADMIN, body } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.url = url;
  req.user = { github_username: user };
  return req;
}

function makeRes() {
  const res = { status: null, body: null };
  res.writeHead = (status) => { res.status = status; };
  res.end = (data) => { res.body = data ? JSON.parse(data) : null; res.done?.(); };
  res.finished = new Promise(resolve => { res.done = resolve; });
  return res;
}

async function call(handlerFn, req) {
  const res = makeRes();
  handlerFn(req, res);
  await res.finished;
  return res;
}

const POSTED = '2026-10-01T00:00:00Z';

function fakeCanvas(overrides = {}) {
  const calls = { count: 0 };
  return {
    calls,
    getCourse: async (id) => { calls.count++; return { id: Number(id), name: 'CS 101', apply_assignment_group_weights: true }; },
    listAssignmentGroups: async () => [
      { id: 2, name: 'Exams', position: 2, group_weight: 40, rules: {}, assignments: [{ id: 21, points_possible: 100 }] },
      { id: 1, name: 'Homework', position: 1, group_weight: 60, rules: {}, assignments: [{ id: 11, points_possible: 10 }] },
    ],
    listStudentEnrollments: async () => [
      { user_id: 100, user: { id: 100, name: 'Bo Zed', sortable_name: 'Zed, Bo', login_id: 'bozed@uni.edu' }, grades: { current_score: 85.5 } },
      { user_id: 101, user: { id: 101, name: 'Al Ash', sortable_name: 'Ash, Al', login_id: 'al' }, grades: { current_score: null } },
      // Same student in a second section.
      { user_id: 100, user: { id: 100, name: 'Bo Zed', sortable_name: 'Zed, Bo', login_id: 'bozed@uni.edu' }, grades: { current_score: 85.5 } },
    ],
    listSubmissionsByStudent: async () => [
      { user_id: 100, submissions: [{ assignment_id: 11, score: 9, posted_at: POSTED }, { assignment_id: 21, score: 80, posted_at: POSTED }] },
      { user_id: 101, submissions: [{ assignment_id: 11, score: 5, posted_at: POSTED }] },
    ],
    listCustomColumns: async () => [{ id: 7, title: 'GitHub' }],
    listCustomColumnData: async () => [{ user_id: 100, content: '@bozed' }],
    ...overrides,
  };
}

function makeHandler({ canvasClient = fakeCanvas(), settings, now, roster = {} } = {}) {
  const state = {
    settings: settings ?? { canvas_course_id: '555', gpa_threshold_2: 70, gpa_threshold_4: 95 },
  };
  const handler = new GradesHandler({
    isAdmin: req => req.user?.github_username === ADMIN,
    getCourse: id => (id === 1 ? { id: 1, github_org: 'org' } : null),
    getGradeSettings: () => state.settings,
    setGpaThresholds: ({ course_id, ...t }) => { state.settings = { ...state.settings, ...t }; return state.settings; },
    listCourseRolesForUser: login => (roster[login.toLowerCase()] ?? []).map(course_id => ({ course_id, role: 'student' })),
    canvasClient,
    canvasUrl: 'https://canvas.example.edu',
    now,
  });
  return { handler, state };
}

test('grades: admin only', async () => {
  const { handler } = makeHandler();
  const res = await call(handler.grades(), makeReq('/api/courses/1/grades', { user: 'student' }));
  assert.equal(res.status, 403);
});

test('grades: 404 for an unknown course', async () => {
  const { handler } = makeHandler();
  const res = await call(handler.grades(), makeReq('/api/courses/9/grades'));
  assert.equal(res.status, 404);
});

test('grades: says when Canvas or the course id is not set up', async () => {
  const noCanvas = makeHandler({ canvasClient: null }).handler;
  let res = await call(noCanvas.grades(), makeReq('/api/courses/1/grades'));
  assert.equal(res.status, 200);
  assert.equal(res.body.canvasConfigured, false);
  assert.equal(res.body.students, undefined);

  const noId = makeHandler({ settings: { canvas_course_id: null, gpa_threshold_2: null, gpa_threshold_4: null } }).handler;
  res = await call(noId.grades(), makeReq('/api/courses/1/grades'));
  assert.equal(res.body.canvasConfigured, true);
  assert.equal(res.body.students, undefined);
});

test('grades: groups in Canvas order, one row per student, Canvas total preferred', async () => {
  const { handler } = makeHandler();
  const res = await call(handler.grades(), makeReq('/api/courses/1/grades'));
  assert.equal(res.status, 200);
  const { groups, students, canvasCourse } = res.body;
  assert.deepEqual(canvasCourse, { id: '555', name: 'CS 101', weighted: true });
  assert.deepEqual(groups, [{ id: '1', name: 'Homework', weight: 60 }, { id: '2', name: 'Exams', weight: 40 }]);
  assert.deepEqual(students, [
    // Canvas had no current score, so the computed one is used.
    { canvas_user_id: '101', name: 'Al Ash', sortable_name: 'Ash, Al', login_id: 'al', groups: { 1: 50, 2: null }, total: 50, github_user: null },
    { canvas_user_id: '100', name: 'Bo Zed', sortable_name: 'Zed, Bo', login_id: 'bozed@uni.edu', groups: { 1: 90, 2: 80 }, total: 85.5, github_user: 'bozed' },
  ]);
});

test('grades: caches Canvas data for 5 minutes, or until refresh=true', async () => {
  const canvas = fakeCanvas();
  let t = 0;
  const { handler } = makeHandler({ canvasClient: canvas, now: () => t });
  await call(handler.grades(), makeReq('/api/courses/1/grades'));
  t = 4 * 60_000;
  await call(handler.grades(), makeReq('/api/courses/1/grades'));
  assert.equal(canvas.calls.count, 1);
  await call(handler.grades(), makeReq('/api/courses/1/grades?refresh=true'));
  assert.equal(canvas.calls.count, 2);
  t = 10 * 60_000;
  await call(handler.grades(), makeReq('/api/courses/1/grades'));
  assert.equal(canvas.calls.count, 3);
});

test('grades: a Canvas failure comes back as an error message', async () => {
  const canvas = fakeCanvas({ getCourse: async () => { throw new Error('Canvas rejected the token (401).'); } });
  const { handler } = makeHandler({ canvasClient: canvas });
  const res = await call(handler.grades(), makeReq('/api/courses/1/grades'));
  assert.equal(res.status, 200);
  assert.match(res.body.error, /rejected the token/);
});

test('saveSettings: validates and saves', async () => {
  const { handler, state } = makeHandler();
  // The Canvas course is set with the course, not here: it's ignored.
  let res = await call(handler.saveSettings(), makeReq('/api/courses/1/grade-settings', { body: { canvas_course_id: '777', gpa_threshold_2: 72, gpa_threshold_4: 96 } }));
  assert.equal(res.status, 200);
  assert.deepEqual(state.settings, { canvas_course_id: '555', gpa_threshold_2: 72, gpa_threshold_4: 96 });

  for (const body of [
    { gpa_threshold_2: 90, gpa_threshold_4: 80 },
    { gpa_threshold_2: 70, gpa_threshold_4: null },
    { gpa_threshold_2: 'x', gpa_threshold_4: 90 },
  ]) {
    res = await call(handler.saveSettings(), makeReq('/api/courses/1/grade-settings', { body }));
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  // Leaving a field out keeps it.
  res = await call(handler.saveSettings(), makeReq('/api/courses/1/grade-settings', { body: { gpa_threshold_2: null, gpa_threshold_4: null } }));
  assert.deepEqual(state.settings, { canvas_course_id: '555', gpa_threshold_2: null, gpa_threshold_4: null });

  res = await call(handler.saveSettings(), makeReq('/api/courses/1/grade-settings', { user: 'student', body: {} }));
  assert.equal(res.status, 403);
});

// ---- Student view -------------------------------------------------------

// Six students, so class stats show. One homework (10 pts, 60%) and one exam
// (100 pts, 40%). Exam scores for Eve and Fay aren't posted yet.
const CLASS = [
  { id: 7801, name: 'Ann Able', login: 'ann', hw: 10, exam: 90, examPosted: true },
  { id: 7802, name: 'Ben Bell', login: 'ben-b', hw: 9, exam: 70, examPosted: true },
  { id: 7803, name: 'Cal Cole', login: 'cal', hw: 8, exam: 60, examPosted: true },
  { id: 7804, name: 'Dee Dunn', login: 'dee', hw: 7, exam: 50, examPosted: true },
  { id: 7805, name: 'Eve Ezra', login: 'eve', hw: 6, exam: 33, examPosted: false },
  { id: 7806, name: 'Fay Fox', login: 'fay', hw: 4, exam: 17, examPosted: false },
];

function classCanvas({ github } = {}) {
  const calls = { created: [] };
  return {
    calls,
    getCourse: async (id) => ({ id: Number(id), name: 'CS 101', apply_assignment_group_weights: true }),
    listAssignmentGroups: async () => [
      { id: 1, name: 'Homework', position: 1, group_weight: 60, rules: {}, assignments: [{ id: 11, points_possible: 10 }] },
      { id: 2, name: 'Exams', position: 2, group_weight: 40, rules: {}, assignments: [{ id: 21, points_possible: 100 }] },
    ],
    // Canvas's own scores: current_score counts posted grades only.
    listStudentEnrollments: async () => CLASS.map(s => ({
      user_id: s.id,
      user: { id: s.id, name: s.name, sortable_name: s.name, login_id: `${s.login}@uni.edu` },
      grades: { current_score: null },
    })),
    listSubmissionsByStudent: async () => CLASS.map(s => ({
      user_id: s.id,
      submissions: [
        { assignment_id: 11, score: s.hw, posted_at: '2026-10-01T00:00:00Z' },
        { assignment_id: 21, score: s.exam, posted_at: s.examPosted ? '2026-11-01T00:00:00Z' : null },
      ],
    })),
    listCustomColumns: async () => [{ id: 7, title: 'GitHub username' }],
    listCustomColumnData: async () => github ?? CLASS.map(s => ({ user_id: s.id, content: s.id === 7802 ? 'https://github.com/Ben-B' : s.login })),
    createCustomColumn: async (courseId, title) => { calls.created.push([courseId, title]); return { id: 8, title }; },
  };
}

const ROSTER = Object.fromEntries(CLASS.map(s => [s.login, [1]]));

function myGrades(handler, user, query = '') {
  return call(handler.myGrades(), makeReq(`/api/courses/1/my-grades${query}`, { user }));
}

test('my-grades: only people on the course roster (or admins)', async () => {
  const { handler } = makeHandler({ canvasClient: classCanvas(), roster: ROSTER });
  assert.equal((await myGrades(handler, 'stranger')).status, 403);
  assert.equal((await myGrades(handler, 'ann')).status, 200);
  assert.equal((await myGrades(handler, ADMIN, '?user=ann')).body.me.name, 'Ann Able');
});

test('my-grades: a student can\'t use ?user= to see someone else', async () => {
  const { handler } = makeHandler({ canvasClient: classCanvas(), roster: ROSTER });
  const res = await myGrades(handler, 'ann', '?user=ben-b');
  assert.equal(res.body.me.name, 'Ann Able');
});

test('my-grades: own grades from posted scores only, plus class stats', async () => {
  const { handler } = makeHandler({ canvasClient: classCanvas(), roster: ROSTER });
  const res = await myGrades(handler, 'Ben-B'); // GitHub logins are case-insensitive
  assert.equal(res.status, 200);
  const body = res.body;
  assert.equal(body.available, true);
  assert.deepEqual(body.me, { name: 'Ben Bell', groups: { 1: 90, 2: 70 }, total: 82, gpa: 3.0 });
  // Exams: only four posted scores, so too few to show.
  assert.deepEqual(body.classStats.groups['2'], { n: 4, hidden: true });
  const hw = body.classStats.groups['1'];
  assert.equal(hw.hidden, false);
  assert.equal(hw.n, 6);
  assert.equal(hw.median, 75);
  assert.equal(body.classStats.total.n, 6);
  assert.equal(typeof body.percentile, 'number');
  assert.equal(body.gpaDistribution.bins.reduce((a, b) => a + b.count, 0), 6);
  assert.equal(body.gpaDistribution.you, '3.0–3.4');
});

test('my-grades: unposted scores don\'t move the student\'s own grade', async () => {
  const { handler } = makeHandler({ canvasClient: classCanvas(), roster: ROSTER });
  const { body } = await myGrades(handler, 'eve');
  // Only the posted homework counts: 6/10.
  assert.deepEqual(body.me.groups, { 1: 60, 2: null });
  assert.equal(body.me.total, 60);
});

test('my-grades: nothing about another student leaks', async () => {
  const { handler } = makeHandler({ canvasClient: classCanvas(), roster: ROSTER });
  const { body } = await myGrades(handler, 'cal');
  const text = JSON.stringify(body);
  for (const other of CLASS.filter(s => s.login !== 'cal')) {
    assert.ok(!text.includes(other.name), `name of ${other.name}`);
    assert.ok(!text.toLowerCase().includes(`"${other.login}`), `login of ${other.name}`);
    assert.ok(!text.includes(String(other.id)), `Canvas id of ${other.name}`);
    assert.ok(!text.includes('@uni.edu'));
  }
  // No per-student list, no lowest or highest, no thresholds.
  assert.equal(body.students, undefined);
  assert.equal(body.settings, undefined);
  assert.ok(!/"(min|max|sd)"/.test(text));
  assert.ok(!/gpa_threshold/.test(text));
});

test('my-grades: class stats are hidden below 5 graded students', async () => {
  const github = CLASS.map(s => ({ user_id: s.id, content: s.login }));
  const canvas = classCanvas({ github });
  const enroll = canvas.listStudentEnrollments;
  canvas.listStudentEnrollments = async () => (await enroll()).slice(0, 4);
  const { handler } = makeHandler({ canvasClient: canvas, roster: ROSTER });
  const { body } = await myGrades(handler, 'ann');
  assert.equal(body.classStats.total.hidden, true);
  assert.equal(body.classStats.gpa.hidden, true);
  assert.equal(body.percentile, null);
  assert.equal(body.gpaDistribution, null);
  assert.ok(!/"(mean|median|q1|q3)"/.test(JSON.stringify(body.classStats)));
});

test('my-grades: not listed, listed twice, or no column', async () => {
  const github = [
    { user_id: 7801, content: 'ann' },
    { user_id: 7802, content: 'shared' },
    { user_id: 7803, content: '@Shared' },
  ];
  const roster = { ...ROSTER, shared: [1] };
  const { handler } = makeHandler({ canvasClient: classCanvas({ github }), roster });

  let { body } = await myGrades(handler, 'dee');
  assert.equal(body.available, false);
  assert.equal(body.reason, 'not-listed');
  assert.equal(body.me, undefined);

  ({ body } = await myGrades(handler, 'shared'));
  assert.equal(body.reason, 'ambiguous');
  assert.ok(!JSON.stringify(body).includes('Ben') && !JSON.stringify(body).includes('Cal'));

  const noColumn = classCanvas();
  noColumn.listCustomColumns = async () => [{ id: 3, title: 'Notes' }];
  ({ body } = await myGrades(makeHandler({ canvasClient: noColumn, roster: ROSTER }).handler, 'ann'));
  assert.equal(body.reason, 'no-github-column');
});

test('my-grades: Canvas errors are not passed to students', async () => {
  const canvas = classCanvas();
  canvas.getCourse = async () => { throw new Error('Canvas rejected the token (401). Check CANVAS_TOKEN.'); };
  const { handler } = makeHandler({ canvasClient: canvas, roster: ROSTER });
  const { body } = await myGrades(handler, 'ann');
  assert.equal(body.reason, 'canvas-error');
  assert.ok(!/TOKEN/.test(body.message));
});

test('grades: admin sees GitHub column problems', async () => {
  const github = [
    { user_id: 7801, content: 'ann' },
    { user_id: 7802, content: 'not a login!' },
    { user_id: 7803, content: 'twin' },
    { user_id: 7804, content: 'TWIN' },
  ];
  const { handler } = makeHandler({ canvasClient: classCanvas({ github }) });
  const { body } = await call(handler.grades(), makeReq('/api/courses/1/grades'));
  assert.equal(body.github.column, 'GitHub username');
  assert.deepEqual(body.github.invalid, ['Ben Bell']);
  assert.deepEqual(body.github.duplicates, [{ login: 'twin', names: ['Cal Cole', 'Dee Dunn'] }]);
  assert.deepEqual(body.github.missing, ['Eve Ezra', 'Fay Fox']);
  // Admins, like students, see posted grades only: Eve's exam isn't posted.
  const eve = body.students.find(s => s.name === 'Eve Ezra');
  assert.deepEqual(eve.groups, { 1: 60, 2: null });
  assert.equal(eve.total, 60);
});

test('canvas-github-column: admin creates it once', async () => {
  const canvas = classCanvas();
  canvas.listCustomColumns = async () => [];
  const { handler } = makeHandler({ canvasClient: canvas });
  const req = () => makeReq('/api/courses/1/canvas-github-column');
  assert.equal((await call(handler.createGithubColumn(), makeReq('/api/courses/1/canvas-github-column', { user: 'ann' }))).status, 403);
  const res = await call(handler.createGithubColumn(), req());
  assert.equal(res.status, 201);
  assert.deepEqual(canvas.calls.created, [['555', 'GitHub']]);
  canvas.listCustomColumns = async () => [{ id: 8, title: 'GitHub' }];
  assert.equal((await call(handler.createGithubColumn(), req())).status, 409);
});

test('githubLoginFrom: names, @names and profile links', () => {
  assert.equal(githubLoginFrom(' octo-cat '), 'octo-cat');
  assert.equal(githubLoginFrom('@octocat'), 'octocat');
  assert.equal(githubLoginFrom('https://github.com/OctoCat/'), 'OctoCat');
  assert.equal(githubLoginFrom('github.com/octocat'), 'octocat');
  assert.equal(githubLoginFrom('-bad'), null);
  assert.equal(githubLoginFrom('two words'), null);
  assert.equal(githubLoginFrom('https://github.com/octocat/repo'), null);
  assert.equal(githubLoginFrom(''), null);
});
