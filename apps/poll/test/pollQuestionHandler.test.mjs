import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PollQuestionHandler } from '../server/handlers/api/pollQuestionHandler.mjs';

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

function makeAdminReq(body) {
  return makeReq(body, { github_username: 'alice' });
}

const ACTIVE_SESSION = { code: 'ABC123', started_at: new Date().toISOString() };

function makeHandler(initial = null) {
  let stored = initial;
  return new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (entry) => { stored = entry; },
    adminUsernames:  new Set(['alice']),
    getSession:      () => ACTIVE_SESSION,
  });
}

const validMultiple = {
  type: 'multiple-choice',
  question_text: 'What is 2 + 2?',
  choices: ['3', '4', '5'],
  set_by: 'u1',
  set_by_username: 'alice',
};

const validOpenEnded = {
  type: 'open-ended',
  question_text: 'Explain recursion.',
  set_by: 'u1',
  set_by_username: 'alice',
};

const validCoding = {
  type: 'coding',
  question_text: 'Write a function that returns the sum of two numbers.',
  language: 'python',
  set_by: 'u1',
  set_by_username: 'alice',
};

const validCodingWithStarter = {
  ...validCoding,
  starter_code: 'def add(a, b):\n    pass',
};

// GET

test('pollQuestionHandler GET: returns 200 with application/json', () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  handler.handleGet()({}, res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'application/json');
});

test('pollQuestionHandler GET: returns liveQuestion null when nothing set', () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  handler.handleGet()({}, res);
  assert.equal(get().body.liveQuestion, null);
});

test('pollQuestionHandler GET: returns stored entry after setLiveQuestion', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res: postRes } = makeRes();
  await h.handlePost()(makeAdminReq(validMultiple), postRes);

  const { res: getRes, get } = makeRes();
  h.handleGet()({}, getRes);
  assert.ok(get().body.liveQuestion);
  assert.equal(get().body.liveQuestion.question.question_text, validMultiple.question_text);
});

// POST — success

test('pollQuestionHandler POST: valid multiple-choice returns 200', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq(validMultiple), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'application/json');
});

test('pollQuestionHandler POST: valid multiple-choice stores correct question', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq(validMultiple), res);
  assert.equal(stored.question.type, 'multiple-choice');
  assert.equal(stored.question.question_text, validMultiple.question_text);
  assert.deepEqual(stored.question.choices, validMultiple.choices);
  assert.equal(stored.set_by, validMultiple.set_by);
  assert.equal(stored.set_by_username, validMultiple.set_by_username);
});

test('pollQuestionHandler POST: valid multiple-choice response body contains liveQuestion', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq(validMultiple), res);
  assert.ok(get().body.liveQuestion);
  assert.equal(get().body.liveQuestion.question.type, 'multiple-choice');
});

test('pollQuestionHandler POST: valid open-ended returns 200', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq(validOpenEnded), res);
  assert.equal(get().statusCode, 200);
});

test('pollQuestionHandler POST: open-ended question has no choices field', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq(validOpenEnded), res);
  assert.equal(Object.hasOwn(stored.question, 'choices'), false);
});

test('pollQuestionHandler POST: set_at is a valid ISO 8601 timestamp', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq(validMultiple), res);
  assert.ok(!isNaN(Date.parse(stored.set_at)));
});

test('pollQuestionHandler POST: successive POSTs replace the live question', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res: r1 } = makeRes();
  await h.handlePost()(makeReq(validMultiple), r1);
  const first = stored.question.question_text;

  const second = { ...validOpenEnded, question_text: 'Second question?' };
  const { res: r2 } = makeRes();
  await h.handlePost()(makeReq(second), r2);

  assert.notEqual(stored.question.question_text, first);
  assert.equal(stored.question.question_text, 'Second question?');
});

// POST — validation failures

test('pollQuestionHandler POST: malformed JSON returns 400 invalid_body', async () => {
  const badReq = { headers: {}, user: { github_username: 'alice' }, [Symbol.asyncIterator]: async function* () { yield 'not json'; } };
  const { res, get } = makeRes();
  await makeHandler().handlePost()(badReq, res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

test('pollQuestionHandler POST: missing question_text returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ type: 'open-ended', set_by: 'u1', set_by_username: 'a' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: whitespace-only question_text returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ ...validOpenEnded, question_text: '   ' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: invalid type returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ ...validMultiple, type: 'ranking' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: multiple-choice with 1 choice returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ ...validMultiple, choices: ['only one'] }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: multiple-choice with empty choices array returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ ...validMultiple, choices: [] }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: multiple-choice with a blank choice returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ ...validMultiple, choices: ['A', ''] }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: multi_select multiple-choice stores multi_select', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res, get } = makeRes();
  await h.handlePost()(makeReq({ ...validMultiple, multi_select: true }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(stored.question.multi_select, true);
});

test('pollQuestionHandler POST: single-select multiple-choice omits multi_select', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq({ ...validMultiple, multi_select: false }), res);
  assert.equal('multi_select' in stored.question, false);
});

test('pollQuestionHandler POST: non-boolean multi_select returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ ...validMultiple, multi_select: 'yes' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: multi_select is ignored on open-ended questions', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq({ ...validOpenEnded, multi_select: true }), res);
  assert.equal('multi_select' in stored.question, false);
});

// POST — admin authorization

test('pollQuestionHandler POST: missing Authorization header returns 403 forbidden', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeReq(validMultiple), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('pollQuestionHandler POST: non-admin username returns 403 forbidden', async () => {
  const { res, get } = makeRes();
  const req = makeReq(validMultiple, { github_username: 'bob' });
  await makeHandler().handlePost()(req, res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('pollQuestionHandler POST: no admin restriction when adminUsernames is empty', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res, get } = makeRes();
  await h.handlePost()(makeReq(validMultiple), res);
  assert.equal(get().statusCode, 200);
});

// POST — coding type

test('pollQuestionHandler POST: valid coding question returns 200', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq(validCoding), res);
  assert.equal(get().statusCode, 200);
});

test('pollQuestionHandler POST: coding question stores language', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq(validCoding), res);
  assert.equal(stored.question.language, 'python');
  assert.equal(stored.question.type, 'coding');
});

test('pollQuestionHandler POST: coding question trims language', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq({ ...validCoding, language: '  python  ' }), res);
  assert.equal(stored.question.language, 'python');
});

test('pollQuestionHandler POST: coding question with starter_code stores it', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq(validCodingWithStarter), res);
  assert.equal(stored.question.starter_code, validCodingWithStarter.starter_code);
});

test('pollQuestionHandler POST: coding question without starter_code has no starter_code field', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq(validCoding), res);
  assert.equal(Object.hasOwn(stored.question, 'starter_code'), false);
});

test('pollQuestionHandler POST: coding question has no choices field', async () => {
  let stored = null;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => stored,
    setLiveQuestion: (e) => { stored = e; },
    getSession:      () => ACTIVE_SESSION,
  });
  const { res } = makeRes();
  await h.handlePost()(makeReq(validCoding), res);
  assert.equal(Object.hasOwn(stored.question, 'choices'), false);
});

test('pollQuestionHandler POST: coding without language returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  const body = { ...validCoding };
  delete body.language;
  await makeHandler().handlePost()(makeAdminReq(body), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: coding with whitespace-only language returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ ...validCoding, language: '   ' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

test('pollQuestionHandler POST: coding with non-string starter_code returns 400 invalid_question', async () => {
  const { res, get } = makeRes();
  await makeHandler().handlePost()(makeAdminReq({ ...validCoding, starter_code: 42 }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_question');
});

// POST — no active session auto-starts one

test('pollQuestionHandler POST: minutes stores minutes and ends_at that many minutes after set_at', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeAdminReq({ ...validMultiple, minutes: 2.5 }), res);
  assert.equal(get().statusCode, 200);
  const entry = get().body.liveQuestion;
  assert.equal(entry.minutes, 2.5);
  assert.equal(Date.parse(entry.ends_at) - Date.parse(entry.set_at), 150000);
});

test('pollQuestionHandler POST: without minutes there is no minutes or ends_at', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeAdminReq(validMultiple), res);
  const entry = get().body.liveQuestion;
  assert.equal('minutes' in entry, false);
  assert.equal('ends_at' in entry, false);
});

for (const minutes of [0, -1, '5', 181, null]) {
  test(`pollQuestionHandler POST: minutes ${JSON.stringify(minutes)} returns 400 invalid_question`, async () => {
    const handler = makeHandler();
    const { res, get } = makeRes();
    await handler.handlePost()(makeAdminReq({ ...validOpenEnded, minutes }), res);
    assert.equal(get().statusCode, 400);
    assert.equal(get().body.error, 'invalid_question');
  });
}

test('pollQuestionHandler POST: no active session auto-starts one', async () => {
  let sessionStarted = false;
  const h = new PollQuestionHandler({
    getLiveQuestion: () => null,
    setLiveQuestion: () => {},
    getSession:      () => null,
    startSession:    () => { sessionStarted = true; },
    clearSubmissions: () => {},
  });
  const { res, get } = makeRes();
  await h.handlePost()(makeReq(validMultiple), res);
  assert.equal(get().statusCode, 200);
  assert.ok(sessionStarted);
});
