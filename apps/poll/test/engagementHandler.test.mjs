import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EngagementHandler } from '../server/handlers/api/engagementHandler.mjs';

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

function makeReq(url = '/api/poll/stats', user = null) {
  return { url, headers: {}, user };
}

function makeAdminReq(url = '/api/poll/stats') {
  return makeReq(url, { github_username: 'alice' });
}

function makeHandler(events = []) {
  let capturedQuery;
  const queryEvents = async (params) => { capturedQuery = params; return events; };
  return {
    handler: new EngagementHandler({ queryEvents, adminUsernames: new Set(['alice']) }),
    getQuery: () => capturedQuery,
  };
}

// Auth

test('engagementHandler: no auth returns 403', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq(), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('engagementHandler: non-admin returns 403', async () => {
  const { handler } = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq('/api/poll/stats', { github_username: 'bob' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('engagementHandler: no admin restriction when adminUsernames is empty', async () => {
  const h = new EngagementHandler({ queryEvents: async () => [], adminUsernames: new Set() });
  const { res, get } = makeRes();
  await h.handle()(makeReq(), res);
  assert.equal(get().statusCode, 200);
});

// Stats

test('engagementHandler: no events returns empty stats array', async () => {
  const { handler } = makeHandler([]);
  const { res, get } = makeRes();
  await handler.handle()(makeAdminReq(), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.stats, []);
});

test('engagementHandler: counts unique questions per student', async () => {
  const events = [
    { username: 'alice', question_set_at: '2026-06-01T10:00:00.000Z', submitted_at: '2026-06-01T10:05:00.000Z' },
    { username: 'alice', question_set_at: '2026-06-01T11:00:00.000Z', submitted_at: '2026-06-01T11:05:00.000Z' },
    { username: 'bob',   question_set_at: '2026-06-01T10:00:00.000Z', submitted_at: '2026-06-01T10:06:00.000Z' },
  ];
  const { handler } = makeHandler(events);
  const { res, get } = makeRes();
  await handler.handle()(makeAdminReq(), res);
  assert.equal(get().body.stats.length, 2);
  const alice = get().body.stats.find(s => s.username === 'alice');
  const bob   = get().body.stats.find(s => s.username === 'bob');
  assert.equal(alice.questions_answered, 2);
  assert.equal(bob.questions_answered, 1);
});

test('engagementHandler: deduplicates re-submissions for same question', async () => {
  const events = [
    { username: 'alice', question_set_at: '2026-06-01T10:00:00.000Z', submitted_at: '2026-06-01T10:05:00.000Z' },
    { username: 'alice', question_set_at: '2026-06-01T10:00:00.000Z', submitted_at: '2026-06-01T10:07:00.000Z' },
  ];
  const { handler } = makeHandler(events);
  const { res, get } = makeRes();
  await handler.handle()(makeAdminReq(), res);
  assert.equal(get().body.stats.length, 1);
  assert.equal(get().body.stats[0].questions_answered, 1);
});

test('engagementHandler: stats are sorted by username', async () => {
  const events = [
    { username: 'zara', question_set_at: '2026-06-01T10:00:00.000Z', submitted_at: '2026-06-01T10:05:00.000Z' },
    { username: 'alice', question_set_at: '2026-06-01T10:00:00.000Z', submitted_at: '2026-06-01T10:06:00.000Z' },
  ];
  const { handler } = makeHandler(events);
  const { res, get } = makeRes();
  await handler.handle()(makeAdminReq(), res);
  assert.equal(get().body.stats[0].username, 'alice');
  assert.equal(get().body.stats[1].username, 'zara');
});

// Query param forwarding

test('engagementHandler: forwards date and time params to queryEvents', async () => {
  const { handler, getQuery } = makeHandler([]);
  const { res } = makeRes();
  await handler.handle()(makeAdminReq('/api/poll/stats?from_date=2026-06-01&to_date=2026-06-30&from_time=09:00&to_time=17:00'), res);
  assert.equal(getQuery().from_date, '2026-06-01');
  assert.equal(getQuery().to_date,   '2026-06-30');
  assert.equal(getQuery().from_time, '09:00');
  assert.equal(getQuery().to_time,   '17:00');
});

test('engagementHandler: includes provided filter params in response', async () => {
  const { handler } = makeHandler([]);
  const { res, get } = makeRes();
  await handler.handle()(makeAdminReq('/api/poll/stats?from_date=2026-06-01&to_date=2026-06-30'), res);
  assert.equal(get().body.from_date, '2026-06-01');
  assert.equal(get().body.to_date,   '2026-06-30');
  assert.equal(get().body.from_time, undefined);
  assert.equal(get().body.to_time,   undefined);
});

test('engagementHandler: omits filter params from response when not provided', async () => {
  const { handler } = makeHandler([]);
  const { res, get } = makeRes();
  await handler.handle()(makeAdminReq(), res);
  assert.ok(!('from_date' in get().body));
  assert.ok(!('to_date'   in get().body));
  assert.ok(!('from_time' in get().body));
  assert.ok(!('to_time'   in get().body));
});
