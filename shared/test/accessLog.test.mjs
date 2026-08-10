import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeAccessLog, readLogs } from '../server/accessLog.mjs';

let dir;
let counter = 0;

const setup = mkdtemp(join(tmpdir(), 'accesslog-')).then(d => { dir = d; });

function freshLogPath() { return join(dir, `test-${counter++}.log`); }

function makeReq({ url = '/test', method = 'GET' } = {}) {
  return { url, method, headers: {}, socket: { remoteAddress: '127.0.0.1' } };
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

function readLog(logPath) {
  try {
    return readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  } catch { return []; }
}

// ── middleware ─────────────────────────────────────────────────────────────────

test('middleware: appends JSON entry to log on finish, with no identifying fields', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp });
  const req = makeReq({ url: '/api/hello', method: 'POST' });
  const res = makeRes(201);
  middleware(req, res);
  res.finish();
  const [entry] = readLog(lp);
  assert.equal(entry.status, 201);
  assert.ok(typeof entry.ts === 'number' && entry.ts > 0);
  assert.ok(typeof entry.latencyMs === 'number' && entry.latencyMs >= 0);
  assert.deepEqual(Object.keys(entry).sort(), ['latencyMs', 'status', 'ts']);
});

test('middleware: appends one line per request', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp });
  for (let i = 0; i < 3; i++) {
    const req = makeReq({ url: `/r/${i}` });
    const res = makeRes();
    middleware(req, res);
    res.finish();
  }
  assert.equal(readLog(lp).length, 3);
});

// ── rotation ───────────────────────────────────────────────────────────────────

test('rotation: rotates log to .1 when file exceeds maxSizeBytes', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, maxSizeBytes: 1 });
  const res = makeRes();
  middleware(makeReq(), res);
  res.finish();
  assert.ok(existsSync(`${lp}.1`));
});

test('rotation: shifts .1 to .2 on second rotation', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, maxSizeBytes: 1 });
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
  const { middleware } = makeAccessLog({ logPath: lp, maxSizeBytes: 1024 * 1024 });
  const res = makeRes();
  middleware(makeReq(), res);
  res.finish();
  assert.ok(!existsSync(`${lp}.1`));
});

test('rotation: caps at maxRotations - drops oldest on overflow', async () => {
  await setup;
  const lp = freshLogPath();
  const { middleware } = makeAccessLog({ logPath: lp, maxSizeBytes: 1, maxRotations: 2 });
  for (let i = 0; i < 4; i++) {
    const res = makeRes();
    middleware(makeReq(), res);
    res.finish();
  }
  assert.ok(!existsSync(`${lp}.3`), '.3 should not exist with maxRotations=2');
});

// ── readLogs ───────────────────────────────────────────────────────────────────

test('readLogs: returns empty array when log does not exist', async () => {
  await setup;
  const lp = freshLogPath();
  assert.deepEqual(await readLogs(lp), []);
});

test('readLogs: reads entries from the active log file', async () => {
  await setup;
  const lp = freshLogPath();
  writeFileSync(lp, [{ ts: 1000, status: 200, latencyMs: 10 }, { ts: 2000, status: 500, latencyMs: 20 }]
    .map(e => JSON.stringify(e)).join('\n') + '\n');
  const entries = await readLogs(lp);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].status, 200);
  assert.equal(entries[1].status, 500);
});

test('readLogs: reads entries from rotated files too', async () => {
  await setup;
  const lp = freshLogPath();
  writeFileSync(lp, JSON.stringify({ ts: 2000, status: 200, latencyMs: 10 }) + '\n');
  writeFileSync(`${lp}.1`, JSON.stringify({ ts: 1000, status: 201, latencyMs: 5 }) + '\n');
  const entries = await readLogs(lp);
  assert.equal(entries.length, 2);
  assert.ok(entries.some(e => e.ts === 1000 && e.status === 201));
  assert.ok(entries.some(e => e.ts === 2000 && e.status === 200));
});

// ── cleanup ────────────────────────────────────────────────────────────────────

test('cleanup temp dir', async () => {
  if (dir) await rm(dir, { recursive: true });
});
