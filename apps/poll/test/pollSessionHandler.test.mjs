import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PollSessionHandler } from '../server/handlers/api/pollSessionHandler.mjs';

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

function makeHandler() {
  let session = null;
  let cleared = false;
  return {
    handler: new PollSessionHandler({
      getSession:       () => session,
      startSession:     (s) => { session = s; },
      endSession:       () => { session = null; },
      clearLiveQuestion: () => { cleared = true; },
      adminUsernames:   new Set(['alice']),
    }),
    getSession: () => session,
    wasCleared: () => cleared,
  };
}

// GET

test('pollSessionHandler GET: returns { session: null } when no session', () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  handler.handleGet()({}, res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.session, null);
});

test('pollSessionHandler GET: returns session object when active', async () => {
  const { handler } = makeHandler();
  const { res: postRes } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'start' }), postRes);

  const { res, get } = makeRes();
  handler.handleGet()({}, res);
  assert.ok(get().body.session);
  assert.equal(typeof get().body.session.code, 'string');
});

// POST — auth

test('pollSessionHandler POST: no auth returns 403 forbidden', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeReq({ action: 'start' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('pollSessionHandler POST: non-admin returns 403 forbidden', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeReq({ action: 'start' }, { github_username: 'bob' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('pollSessionHandler POST: no admin restriction when adminUsernames is empty', async () => {
  let session = null;
  const h = new PollSessionHandler({
    getSession:        () => session,
    startSession:      (s) => { session = s; },
    endSession:        () => { session = null; },
    clearLiveQuestion: () => {},
  });
  const { res, get } = makeRes();
  await h.handlePost()(makeReq({ action: 'start' }), res);
  assert.equal(get().statusCode, 200);
});

// POST — start

test('pollSessionHandler POST start: returns 200 with session', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'start' }), res);
  assert.equal(get().statusCode, 200);
  assert.ok(get().body.session);
});

test('pollSessionHandler POST start: session has 6-char code and valid ISO started_at', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'start' }), res);
  const { code, started_at } = get().body.session;
  assert.equal(code.length, 6);
  assert.ok(!isNaN(Date.parse(started_at)));
});

test('pollSessionHandler POST start: code contains only valid characters', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'start' }), res);
  const { code } = get().body.session;
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
});

test('pollSessionHandler POST start: clears live question', async () => {
  const { handler, wasCleared } = makeHandler();
  const { res } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'start' }), res);
  assert.ok(wasCleared());
});

// POST — end

test('pollSessionHandler POST end: returns 200 with null session', async () => {
  const { handler } = makeHandler();
  const { res: startRes } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'start' }), startRes);

  const { res, get } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'end' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.session, null);
});

test('pollSessionHandler POST end: idempotent — ending with no session returns 200', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'end' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body.session, null);
});

test('pollSessionHandler POST end: clears live question', async () => {
  const { handler, wasCleared } = makeHandler();
  const { res } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'end' }), res);
  assert.ok(wasCleared());
});

// POST — validation

test('pollSessionHandler POST: malformed JSON returns 400 invalid_body', async () => {
  const { handler } = makeHandler();
  const badReq = { headers: {}, user: { github_username: 'alice' }, [Symbol.asyncIterator]: async function* () { yield 'not json'; } };
  const { res, get } = makeRes();
  await handler.handlePost()(badReq, res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

test('pollSessionHandler POST: invalid action returns 400 invalid_action', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handlePost()(makeAdminReq({ action: 'pause' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_action');
});
