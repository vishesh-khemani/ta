import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { GradesHandler } from '../server/handlers/api/gradesHandler.mjs';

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
      { user_id: 100, submissions: [{ assignment_id: 11, score: 9 }, { assignment_id: 21, score: 80 }] },
      { user_id: 101, submissions: [{ assignment_id: 11, score: 5 }] },
    ],
    ...overrides,
  };
}

function makeHandler({ canvasClient = fakeCanvas(), settings, now } = {}) {
  const state = {
    settings: settings ?? { canvas_course_id: '555', gpa_threshold_2: 70, gpa_threshold_4: 95 },
  };
  const handler = new GradesHandler({
    isAdmin: req => req.user?.github_username === ADMIN,
    getCourse: id => (id === 1 ? { id: 1, github_org: 'org' } : null),
    getGradeSettings: () => state.settings,
    setGpaThresholds: ({ course_id, ...t }) => { state.settings = { ...state.settings, ...t }; return state.settings; },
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
    { canvas_user_id: '101', name: 'Al Ash', sortable_name: 'Ash, Al', login_id: 'al', groups: { 1: 50, 2: null }, total: 50 },
    { canvas_user_id: '100', name: 'Bo Zed', sortable_name: 'Zed, Bo', login_id: 'bozed@uni.edu', groups: { 1: 90, 2: 80 }, total: 85.5 },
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
