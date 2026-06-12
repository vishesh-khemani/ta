import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeAccessLog } from '../server/accessLog.mjs';

let dir;
let counter = 0;
const adminSet = new Set(['admin']);

const setup = mkdtemp(join(tmpdir(), 'accesslog-')).then(d => { dir = d; });

function freshLogPath() { return join(dir, `test-${counter++}.log`); }

function makeReq({ url = '/test', method = 'GET', headers = {}, user = null } = {}) {
  return { url, method, headers, user, socket: { remoteAddress: '127.0.0.1' } };
}

function makeRes(statusCode = 200) {
  const listeners = [];
  const res = {
    statusCode,
    on: (event, cb) => { if (event === 'finish') listeners.push(cb); },
    writeHead: (code, hdrs) => { res.statusCode = code; res._headers = hdrs ?? {}; },
    end: (body) => { res._body = body; },
    _headers: {},
    _body: null,
    finish: () => listeners.forEach(cb => cb()),
  };
  return res;
}

function seed(logPath, entries) {
  writeFileSync(logPath, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
}

function readLog(logPath) {
  try {
    return readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  } catch { return []; }
}

async function handlerRequest(logPath, queryString) {
  const { handler } = makeAccessLog({ logPath, adminUsernames: adminSet });
  const req = makeReq({ url: `/logs/access?format=json&${queryString}`, user: { github_username: 'admin' } });
  const res = makeRes();
  await handler(req, res);
  return JSON.parse(res._body);
}

// ── middleware ─────────────────────────────────────────────────────────────────

test('middleware: appends JSON entry to log on finish', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ url: '/api/hello', method: 'POST', user: { github_username: 'alice' } });
  const res = makeRes(201);
  middleware(req, res);
  res.finish();
  const [entry] = readLog(lp);
  assert.equal(entry.method, 'POST');
  assert.equal(entry.path, '/api/hello');
  assert.equal(entry.github_username, 'alice');
  assert.equal(entry.status, 201);
  assert.ok(typeof entry.ts === 'number' && entry.ts > 0);
  assert.ok(typeof entry.latencyMs === 'number' && entry.latencyMs >= 0);
});

test('middleware: strips query string from logged path', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ url: '/api/search?q=foo&page=2' });
  const res = makeRes();
  middleware(req, res);
  res.finish();
  const [entry] = readLog(lp);
  assert.equal(entry.path, '/api/search');
});

test('middleware: records null github_username for unauthenticated requests', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  middleware(makeReq({ user: null }), makeRes());
  const res = makeRes();
  const req = makeReq({ user: null });
  makeAccessLog({ logPath: lp, adminUsernames: adminSet }).middleware(req, res);
  res.finish();
  const entries = readLog(lp);
  assert.equal(entries[entries.length - 1].github_username, null);
});

test('middleware: reads ip from x-forwarded-for header', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ headers: { 'x-forwarded-for': '203.0.113.5' } });
  const res = makeRes();
  middleware(req, res);
  res.finish();
  const [entry] = readLog(lp);
  assert.equal(entry.ip, '203.0.113.5');
});

test('middleware: falls back to socket.remoteAddress when no x-forwarded-for', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ headers: {} });
  const res = makeRes();
  middleware(req, res);
  res.finish();
  const [entry] = readLog(lp);
  assert.equal(entry.ip, '127.0.0.1');
});

test('middleware: appends one line per request', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  for (let i = 0; i < 3; i++) {
    const req = makeReq({ url: `/r/${i}` });
    const res = makeRes();
    middleware(req, res);
    res.finish();
  }
  assert.equal(readLog(lp).length, 3);
});

test('middleware: uses custom getUser function', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({
    logPath: lp,
    adminUsernames: adminSet,
    getUser: (req) => req.headers['x-user'] ?? null,
  });
  const req = makeReq({ headers: { 'x-user': 'custom-user' } });
  const res = makeRes();
  middleware(req, res);
  res.finish();
  const [entry] = readLog(lp);
  assert.equal(entry.github_username, 'custom-user');
});

// ── rotation ───────────────────────────────────────────────────────────────────

test('rotation: rotates log to .1 when file exceeds maxSizeBytes', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet, maxSizeBytes: 1 });
  const res = makeRes();
  middleware(makeReq(), res);
  res.finish();
  assert.ok(existsSync(`${lp}.1`));
});

test('rotation: shifts .1 to .2 on second rotation', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet, maxSizeBytes: 1 });
  for (let i = 0; i < 2; i++) {
    const res = makeRes();
    middleware(makeReq(), res);
    res.finish();
  }
  assert.ok(existsSync(`${lp}.2`));
});

test('rotation: does not rotate when file is below maxSizeBytes', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet, maxSizeBytes: 1024 * 1024 });
  const res = makeRes();
  middleware(makeReq(), res);
  res.finish();
  assert.ok(!existsSync(`${lp}.1`));
});

test('rotation: caps at maxRotations - drops oldest on overflow', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, adminUsernames: adminSet, maxSizeBytes: 1, maxRotations: 2 });
  for (let i = 0; i < 4; i++) {
    const res = makeRes();
    middleware(makeReq(), res);
    res.finish();
  }
  assert.ok(!existsSync(`${lp}.3`), '.3 should not exist with maxRotations=2');
});

// ── handler: auth ──────────────────────────────────────────────────────────────

test('handler: returns 401 when no user', async () => {
  await setup;
  const lp = freshLogPath();
  const { handler } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ url: '/logs/access?format=json', user: null });
  const res = makeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 401);
  assert.ok(JSON.parse(res._body).error);
});

test('handler: returns 403 when user is not admin', async () => {
  await setup;
  const lp = freshLogPath();
  const { handler } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ url: '/logs/access?format=json', user: { github_username: 'attacker' } });
  const res = makeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 403);
  assert.ok(JSON.parse(res._body).error);
});

test('handler: uses custom getUser for auth checks', async () => {
  await setup;
  const lp = freshLogPath();
  const { handler } = makeAccessLog({
    logPath: lp,
    adminUsernames: adminSet,
    getUser: (req) => req.headers['x-user'] ?? null,
  });
  const req = makeReq({ url: '/logs/access?format=json', headers: { 'x-user': 'admin' } });
  const res = makeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
});

// ── handler: response format ───────────────────────────────────────────────────

test('handler: serves HTML for browser request', async () => {
  await setup;
  const lp = freshLogPath();
  const { handler } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ url: '/logs/access', headers: {}, user: { github_username: 'admin' } });
  const res = makeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res._headers['Content-Type'], 'text/html');
  assert.ok(res._body.includes('<!DOCTYPE html>'));
  assert.ok(res._body.includes('/logs/access'));
});

test('handler: serves JSON for format=json', async () => {
  await setup;
  const lp = freshLogPath();
  const { handler } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ url: '/logs/access?format=json', user: { github_username: 'admin' } });
  const res = makeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res._headers['Content-Type'], 'application/json');
  assert.ok(Array.isArray(JSON.parse(res._body)));
});

test('handler: serves JSON for Accept: application/json', async () => {
  await setup;
  const lp = freshLogPath();
  const { handler } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ url: '/logs/access', headers: { accept: 'application/json' }, user: { github_username: 'admin' } });
  const res = makeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res._headers['Content-Type'], 'application/json');
});

test('handler: returns empty array when log does not exist', async () => {
  await setup;
  const lp = freshLogPath();
  const { handler } = makeAccessLog({ logPath: lp, adminUsernames: adminSet });
  const req = makeReq({ url: '/logs/access?format=json', user: { github_username: 'admin' } });
  const res = makeRes();
  await handler(req, res);
  assert.deepEqual(JSON.parse(res._body), []);
});

// ── handler: filtering ─────────────────────────────────────────────────────────

const ENTRIES = [
  { ts: 1000, method: 'GET',    path: '/api/a', github_username: 'alice', status: 200, latencyMs: 10, ip: null },
  { ts: 2000, method: 'POST',   path: '/api/b', github_username: 'bob',   status: 201, latencyMs: 20, ip: null },
  { ts: 3000, method: 'GET',    path: '/other', github_username: 'alice', status: 404, latencyMs: 5,  ip: null },
  { ts: 4000, method: 'DELETE', path: '/api/c', github_username: 'carol', status: 500, latencyMs: 50, ip: null },
];

test('handler: filters by user', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'user=alice');
  assert.equal(data.length, 2);
  assert.ok(data.every(e => e.github_username === 'alice'));
});

test('handler: filters by method', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'method=POST');
  assert.equal(data.length, 1);
  assert.equal(data[0].method, 'POST');
});

test('handler: filters by path prefix', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'path=/api');
  assert.equal(data.length, 3);
  assert.ok(data.every(e => e.path.startsWith('/api')));
});

test('handler: filters by status', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'status=200');
  assert.equal(data.length, 1);
  assert.equal(data[0].status, 200);
});

test('handler: filters by from timestamp', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'from=2500');
  assert.equal(data.length, 2);
  assert.ok(data.every(e => e.ts >= 2500));
});

test('handler: filters by to timestamp', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'to=2000');
  assert.equal(data.length, 2);
  assert.ok(data.every(e => e.ts <= 2000));
});

test('handler: skips malformed lines in log', async () => {
  await setup;
  const lp = freshLogPath();
  writeFileSync(lp, 'not-json\n' + JSON.stringify(ENTRIES[0]) + '\nbad{}\n');
  const data = await handlerRequest(lp, '');
  assert.equal(data.length, 1);
});

// ── handler: sorting ───────────────────────────────────────────────────────────

test('handler: default sort is ts descending', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, '');
  for (let i = 1; i < data.length; i++) assert.ok(data[i - 1].ts >= data[i].ts);
});

test('handler: sort ascending by ts', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'sort=ts&order=asc');
  for (let i = 1; i < data.length; i++) assert.ok(data[i - 1].ts <= data[i].ts);
});

test('handler: sort descending by latencyMs', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'sort=latencyMs&order=desc');
  for (let i = 1; i < data.length; i++) assert.ok(data[i - 1].latencyMs >= data[i].latencyMs);
});

// ── handler: limit ─────────────────────────────────────────────────────────────

test('handler: limit caps results', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, ENTRIES);
  const data = await handlerRequest(lp, 'limit=2');
  assert.equal(data.length, 2);
});

// ── handler: rotated files ─────────────────────────────────────────────────────

test('handler: reads entries from rotated files', async () => {
  await setup;
  const lp = freshLogPath();
  seed(lp, [ENTRIES[0]]);
  writeFileSync(`${lp}.1`, JSON.stringify(ENTRIES[1]) + '\n');
  const data = await handlerRequest(lp, 'sort=ts&order=asc');
  assert.equal(data.length, 2);
  assert.equal(data[0].ts, ENTRIES[0].ts);
  assert.equal(data[1].ts, ENTRIES[1].ts);
});

// ── cleanup ────────────────────────────────────────────────────────────────────

test('cleanup temp dir', async () => {
  if (dir) await rm(dir, { recursive: true });
});
