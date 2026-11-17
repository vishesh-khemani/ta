import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SubmissionHandler } from '../server/handlers/api/submissionHandler.mjs';

function makeRes() {
  let statusCode, body, contentType;
  return {
    res: {
      writeHead: (code, headers) => { statusCode = code; contentType = headers?.['Content-Type']; },
      end: (b) => { body = JSON.parse(b); },
    },
    get: () => ({ statusCode, body, contentType }),
  };
}

function makeReq(body, user = null) {
  const str = JSON.stringify(body);
  return { headers: {}, user, [Symbol.asyncIterator]: async function* () { yield str; } };
}

function makeAuthReq(body, username = 'bob') {
  return makeReq(body, { github_username: username });
}

const ACTIVE_SESSION = { code: 'ABC123', started_at: new Date().toISOString() };

function makeLiveQuestion(type, extra = {}) {
  return {
    question: { type, question_text: 'Q?', ...extra },
    set_by: 'u1',
    set_by_username: 'alice',
    set_at: new Date().toISOString(),
  };
}

function makeHandler({ liveQuestion = null, session = ACTIVE_SESSION, submissions = new Map(), adminUsernames = new Set() } = {}) {
  return new SubmissionHandler({
    getSubmissions:  () => Array.from(submissions, ([username, answer]) => ({ username, answer })),
    addSubmission:   (u, a) => submissions.set(u, a),
    getLiveQuestion: () => liveQuestion,
    getSession:      () => session,
    adminUsernames,
  });
}

// GET

test('submissionHandler GET: missing token returns 401 unauthorized', () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  handler.handleGet()({}, res);
  assert.equal(get().statusCode, 401);
  assert.equal(get().body.error, 'unauthorized');
});

test('submissionHandler GET: returns 200 with application/json', () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  handler.handleGet()(makeReq(null, { github_username: 'bob' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'application/json');
});

test('submissionHandler GET: returns submissions and question', () => {
  const lq = makeLiveQuestion('open-ended');
  const handler = makeHandler({ liveQuestion: lq });
  const { res, get } = makeRes();
  handler.handleGet()(makeReq(null, { github_username: 'bob' }), res);
  assert.ok('submissions' in get().body);
  assert.ok('question' in get().body);
  assert.deepEqual(get().body.question, lq);
});

test('submissionHandler GET: non-admin only sees their own submission', () => {
  const submissions = new Map([
    ['bob',   { response_text: 'bob answer' }],
    ['alice', { response_text: 'alice answer' }],
  ]);
  const handler = makeHandler({ submissions, adminUsernames: new Set(['alice']) });
  const { res, get } = makeRes();
  handler.handleGet()(makeReq(null, { github_username: 'bob' }), res);
  assert.deepEqual(get().body.submissions.map(s => s.username), ['bob']);
});

test('submissionHandler GET: admin sees all submissions', () => {
  const submissions = new Map([
    ['bob',   { response_text: 'bob answer' }],
    ['alice', { response_text: 'alice answer' }],
  ]);
  const handler = makeHandler({ submissions, adminUsernames: new Set(['alice']) });
  const { res, get } = makeRes();
  handler.handleGet()(makeReq(null, { github_username: 'alice' }), res);
  assert.deepEqual(get().body.submissions.map(s => s.username).sort(), ['alice', 'bob']);
});

// POST — auth / session / question guards

test('submissionHandler POST: missing token returns 401 unauthorized', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended') });
  const { res, get } = makeRes();
  await handler.handlePost()(makeReq({ response_text: 'hi' }), res);
  assert.equal(get().statusCode, 401);
  assert.equal(get().body.error, 'unauthorized');
});

test('submissionHandler POST: no active session returns 409 no_active_session', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended'), session: null });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: 'hi' }), res);
  assert.equal(get().statusCode, 409);
  assert.equal(get().body.error, 'no_active_session');
});

test('submissionHandler POST: no live question returns 409 no_live_question', async () => {
  const handler = makeHandler({ liveQuestion: null });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: 'hi' }), res);
  assert.equal(get().statusCode, 409);
  assert.equal(get().body.error, 'no_live_question');
});

test('submissionHandler POST: malformed JSON returns 400 invalid_body', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended') });
  const { res, get } = makeRes();
  const badReq = { headers: {}, user: { github_username: 'bob' }, [Symbol.asyncIterator]: async function* () { yield 'not json'; } };
  await handler.handlePost()(badReq, res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

// POST — multiple-choice

test('submissionHandler POST: valid multiple-choice submission returns 200', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('multiple-choice', { choices: ['A', 'B'] }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ choice_index: 0 }), res);
  assert.equal(get().statusCode, 200);
});

test('submissionHandler POST: multiple-choice stores choice_index', async () => {
  const submissions = new Map();
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('multiple-choice', { choices: ['A', 'B'] }), submissions });
  const { res } = makeRes();
  await handler.handlePost()(makeAuthReq({ choice_index: 1 }, 'bob'), res);
  assert.equal(submissions.get('bob').choice_index, 1);
});

test('submissionHandler POST: multiple-choice response body has submission with username', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('multiple-choice', { choices: ['A', 'B'] }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ choice_index: 0 }, 'bob'), res);
  assert.equal(get().body.submission.username, 'bob');
});

test('submissionHandler POST: multiple-choice missing choice_index returns 400 invalid_answer', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('multiple-choice', { choices: ['A', 'B'] }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({}), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_answer');
});

test('submissionHandler POST: multiple-choice negative choice_index returns 400 invalid_answer', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('multiple-choice', { choices: ['A', 'B'] }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ choice_index: -1 }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_answer');
});

test('submissionHandler POST: multiple-choice non-integer choice_index returns 400 invalid_answer', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('multiple-choice', { choices: ['A', 'B'] }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ choice_index: 0.5 }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_answer');
});

// POST — multi-select multiple-choice

const multiQuestion = () => makeLiveQuestion('multiple-choice', { choices: ['A', 'B', 'C'], multi_select: true });

test('submissionHandler POST: multi-select stores sorted choice_indices', async () => {
  const submissions = new Map();
  const handler = makeHandler({ liveQuestion: multiQuestion(), submissions });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ choice_indices: [2, 0] }, 'bob'), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(submissions.get('bob'), { choice_indices: [0, 2] });
});

for (const [desc, body] of [
  ['missing choice_indices', {}],
  ['single choice_index instead of choice_indices', { choice_index: 0 }],
  ['empty choice_indices', { choice_indices: [] }],
  ['out-of-range index', { choice_indices: [0, 3] }],
  ['negative index', { choice_indices: [-1] }],
  ['non-integer index', { choice_indices: [0.5] }],
  ['repeated index', { choice_indices: [1, 1] }],
]) {
  test(`submissionHandler POST: multi-select with ${desc} returns 400 invalid_answer`, async () => {
    const handler = makeHandler({ liveQuestion: multiQuestion() });
    const { res, get } = makeRes();
    await handler.handlePost()(makeAuthReq(body), res);
    assert.equal(get().statusCode, 400);
    assert.equal(get().body.error, 'invalid_answer');
  });
}

test('submissionHandler POST: single-select rejects choice_indices without choice_index', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('multiple-choice', { choices: ['A', 'B'] }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ choice_indices: [0] }), res);
  assert.equal(get().statusCode, 400);
});

// POST — open-ended

test('submissionHandler POST: valid open-ended text submission returns 200', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended') });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: 'my answer' }), res);
  assert.equal(get().statusCode, 200);
});

test('submissionHandler POST: open-ended stores trimmed response_text', async () => {
  const submissions = new Map();
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended'), submissions });
  const { res } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: '  my answer  ' }, 'bob'), res);
  assert.equal(submissions.get('bob').response_text, 'my answer');
});

test('submissionHandler POST: open-ended with image_data returns 200', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended') });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ image_data: 'data:image/png;base64,abc' }), res);
  assert.equal(get().statusCode, 200);
});

test('submissionHandler POST: open-ended empty body returns 400 invalid_answer', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended') });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({}), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_answer');
});

test('submissionHandler POST: open-ended whitespace-only response_text returns 400 invalid_answer', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended') });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: '   ' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_answer');
});

// POST — coding

test('submissionHandler POST: valid coding submission returns 200', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('coding', { language: 'python' }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: 'def add(a, b): return a + b' }), res);
  assert.equal(get().statusCode, 200);
});

test('submissionHandler POST: coding stores response_text', async () => {
  const submissions = new Map();
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('coding', { language: 'python' }), submissions });
  const { res } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: 'print("hi")' }, 'bob'), res);
  assert.equal(submissions.get('bob').response_text, 'print("hi")');
});

test('submissionHandler POST: coding missing response_text returns 400 invalid_answer', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('coding', { language: 'python' }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({}), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_answer');
});

test('submissionHandler POST: coding whitespace-only response_text returns 400 invalid_answer', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('coding', { language: 'python' }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: '   ' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_answer');
});

test('submissionHandler POST: coding with only image_data returns 400 invalid_answer', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('coding', { language: 'python' }) });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ image_data: 'data:image/png;base64,abc' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_answer');
});

// POST — general submission shape

test('submissionHandler POST: submission response includes submitted_at timestamp', async () => {
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended') });
  const { res, get } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: 'hello' }), res);
  assert.ok(!isNaN(Date.parse(get().body.submission.submitted_at)));
});

test('submissionHandler POST: later submission for same user overwrites earlier', async () => {
  const submissions = new Map();
  const handler = makeHandler({ liveQuestion: makeLiveQuestion('open-ended'), submissions });
  const { res: r1 } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: 'first' }, 'bob'), r1);
  const { res: r2 } = makeRes();
  await handler.handlePost()(makeAuthReq({ response_text: 'second' }, 'bob'), r2);
  assert.equal(submissions.get('bob').response_text, 'second');
  assert.equal(submissions.size, 1);
});
