import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UsageHandler } from '../server/handlers/api/usageHandler.mjs';

function makeRes() {
  let statusCode, body;
  return {
    res: {
      writeHead: (code) => { statusCode = code; },
      end: (b) => { body = JSON.parse(b); },
    },
    get: () => ({ statusCode, body }),
  };
}

function makeReq(url = '/api/usage', user = null) {
  return { url, user };
}

function makeHandler({ events = [], adminUsernames = new Set() } = {}) {
  return new UsageHandler({ queryEvents: async () => events, adminUsernames });
}

// ── success ────────────────────────────────────────────────────────────────────

test('usageHandler: returns 200 with empty stats when no events', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq(), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.stats, []);
});

test('usageHandler: counts runs per username sorted alphabetically', async () => {
  const events = [
    { username: 'carol', language: 'python',     ran_at: '2026-06-01T10:00:00.000Z' },
    { username: 'alice', language: 'javascript', ran_at: '2026-06-01T11:00:00.000Z' },
    { username: 'alice', language: 'python',     ran_at: '2026-06-01T12:00:00.000Z' },
    { username: 'bob',   language: 'rust',       ran_at: '2026-06-01T13:00:00.000Z' },
  ];
  const handler = makeHandler({ events });
  const { res, get } = makeRes();
  await handler.handle()(makeReq(), res);
  assert.equal(get().statusCode, 200);
  assert.deepEqual(get().body.stats, [
    { username: 'alice', runs: 2, byLanguage: { javascript: 1, python: 1 } },
    { username: 'bob',   runs: 1, byLanguage: { rust: 1 } },
    { username: 'carol', runs: 1, byLanguage: { python: 1 } },
  ]);
});

test('usageHandler: echoes date/time filter params in response', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq('/api/usage?from_date=2026-06-01&to_date=2026-06-30&from_time=09:00&to_time=17:00'), res);
  assert.equal(get().body.from_date, '2026-06-01');
  assert.equal(get().body.to_date,   '2026-06-30');
  assert.equal(get().body.from_time, '09:00');
  assert.equal(get().body.to_time,   '17:00');
});

test('usageHandler: omits filter keys not provided', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq(), res);
  assert.ok(!('from_date' in get().body));
  assert.ok(!('to_date'   in get().body));
  assert.ok(!('from_time' in get().body));
  assert.ok(!('to_time'   in get().body));
});

// ── admin auth ─────────────────────────────────────────────────────────────────

test('usageHandler: returns 403 when adminUsernames set and user is not admin', async () => {
  const handler = makeHandler({ adminUsernames: new Set(['admin']) });
  const { res, get } = makeRes();
  await handler.handle()(makeReq('/api/usage', { github_username: 'alice' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'forbidden');
});

test('usageHandler: returns 403 when adminUsernames set and req.user is null', async () => {
  const handler = makeHandler({ adminUsernames: new Set(['admin']) });
  const { res, get } = makeRes();
  await handler.handle()(makeReq('/api/usage', null), res);
  assert.equal(get().statusCode, 403);
});

test('usageHandler: allows admin user through', async () => {
  const handler = makeHandler({ adminUsernames: new Set(['admin']) });
  const { res, get } = makeRes();
  await handler.handle()(makeReq('/api/usage', { github_username: 'admin' }), res);
  assert.equal(get().statusCode, 200);
});

test('usageHandler: allows all users when adminUsernames is empty', async () => {
  const handler = makeHandler({ adminUsernames: new Set() });
  const { res, get } = makeRes();
  await handler.handle()(makeReq('/api/usage', null), res);
  assert.equal(get().statusCode, 200);
});
