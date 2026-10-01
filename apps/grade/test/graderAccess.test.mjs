import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { makeGraderAccess } from '../server/graderAccess.mjs';
import { CommentHandler } from '../server/handlers/commentHandler.mjs';
import { makeCommentStore } from '../server/store/commentStore.mjs';

const ADMIN = 'admin-user';

// The fake hw reads the username back out of the bearer token.
function makeReq(username, url = '/api/courses/1/assignments/1/scores') {
  return { url, user: { github_username: username }, headers: { authorization: `Bearer ${username}` } };
}

function makeRes() {
  let statusCode, body;
  return {
    res: { writeHead: c => { statusCode = c; }, end: b => { body = b; } },
    get: () => ({ statusCode, body: body ? JSON.parse(body) : undefined }),
  };
}

function accessFor(graders, opts = {}) {
  const calls = opts.calls ?? [];
  return makeGraderAccess({
    hwUrl: 'http://hw',
    cookiePat: /(?:^|;\s*)grade_token=([^;]+)/,
    adminUsernames: new Set([ADMIN]),
    ttlMs: opts.ttlMs,
    fetchImpl: async (url, { headers }) => {
      calls.push(url);
      if (opts.fail) throw new Error('down');
      const username = headers.Authorization.replace('Bearer ', '');
      return { ok: true, json: async () => ({ courseIds: graders[username] ?? [] }) };
    },
  });
}

const ok = (req, res) => { res.writeHead(200); res.end('{}'); };

test('graderAccess course: admin passes without asking hw', async () => {
  const calls = [];
  const access = accessFor({}, { calls });
  const { res, get } = makeRes();
  await access.course(ok)(makeReq(ADMIN), res);
  assert.equal(get().statusCode, 200);
  assert.equal(calls.length, 0);
});

test('graderAccess course: grader passes for their course, 403 for others', async () => {
  const access = accessFor({ 'ta-user': [1] });
  let r = makeRes();
  await access.course(ok)(makeReq('ta-user', '/api/courses/1/assignments/3/scores'), r.res);
  assert.equal(r.get().statusCode, 200);
  r = makeRes();
  await access.course(ok)(makeReq('ta-user', '/api/courses/2/assignments/3/scores'), r.res);
  assert.equal(r.get().statusCode, 403);
  r = makeRes();
  await access.course(ok)(makeReq('ta-user', '/api/courses/1'), r.res);
  assert.equal(r.get().statusCode, 200);
});

test('graderAccess course: course id must match exactly (1 does not grant 10)', async () => {
  const access = accessFor({ 'ta-user': [1] });
  const { res, get } = makeRes();
  await access.course(ok)(makeReq('ta-user', '/api/courses/10/assignments/3/scores'), res);
  assert.equal(get().statusCode, 403);
});

test('graderAccess course: non-grader is forbidden', async () => {
  const access = accessFor({});
  const { res, get } = makeRes();
  await access.course(ok)(makeReq('student'), res);
  assert.equal(get().statusCode, 403);
});

test('graderAccess course: hw unreachable returns 502 for non-admins', async () => {
  const access = accessFor({}, { fail: true });
  const { res, get } = makeRes();
  await access.course(ok)(makeReq('ta-user'), res);
  assert.equal(get().statusCode, 502);
});

test('graderAccess: caches hw lookups per user within the ttl', async () => {
  const calls = [];
  const access = accessFor({ 'ta-user': [1] }, { calls });
  for (let i = 0; i < 3; i++) await access.course(ok)(makeReq('ta-user'), makeRes().res);
  assert.equal(calls.length, 1);
});

test('graderAccess anyCourse: grader of any course passes, non-grader 403', async () => {
  const access = accessFor({ 'ta-user': [1] });
  let r = makeRes();
  await access.anyCourse(ok)(makeReq('ta-user', '/api/assignments/5'), r.res);
  assert.equal(r.get().statusCode, 200);
  r = makeRes();
  await access.anyCourse(ok)(makeReq('student', '/api/assignments/5'), r.res);
  assert.equal(r.get().statusCode, 403);
});

test('graderAccess admin: graders are forbidden', async () => {
  const access = accessFor({ 'ta-user': [1] });
  let r = makeRes();
  await access.admin(ok)(makeReq('ta-user'), r.res);
  assert.equal(r.get().statusCode, 403);
  r = makeRes();
  await access.admin(ok)(makeReq(ADMIN), r.res);
  assert.equal(r.get().statusCode, 200);
});

test('graderAccess describe: reports canGrade', async () => {
  const access = accessFor({ 'ta-user': [1] });
  assert.deepEqual(await access.describe(makeReq(ADMIN)), { isAdmin: true, canGrade: true });
  assert.deepEqual(await access.describe(makeReq('ta-user')), { isAdmin: false, canGrade: true });
  assert.deepEqual(await access.describe(makeReq('student')), { isAdmin: false, canGrade: false });
  const down = accessFor({}, { fail: true });
  assert.deepEqual(await down.describe(makeReq('ta-user')), { isAdmin: false, canGrade: false });
});

// Comment ids are global, so update/delete must stay inside the URL's course.

function tmpDb() {
  return path.join(os.tmpdir(), `grader-access-test-${Math.random().toString(36).slice(2)}.db`);
}

function bodyReq(method, url, body) {
  const req = { method, url, headers: {}, on(evt, cb) {
    if (evt === 'data' && body) cb(Buffer.from(JSON.stringify(body)));
    if (evt === 'end') cb();
    return req;
  } };
  return req;
}

test('commentHandler: update/remove refuse comments from another course', async () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const handler = new CommentHandler({ commentStore: store });
    const other = store.addComment('2', '7', 'hw-bob', 'Foo.java', 3, 'course 2 comment', -1);

    let r = makeRes();
    await handler.update()(bodyReq('PATCH', `/api/courses/1/assignments/7/repos/hw-bob/comments/${other.id}`, { body: 'hijack' }), r.res);
    assert.equal(r.get().statusCode, 404);
    assert.equal(store.getComment(other.id).body, 'course 2 comment');

    r = makeRes();
    await handler.remove()(bodyReq('DELETE', `/api/courses/1/assignments/7/repos/hw-bob/comments/${other.id}`), r.res);
    assert.equal(r.get().statusCode, 404);
    assert.ok(store.getComment(other.id));

    r = makeRes();
    await handler.update()(bodyReq('PATCH', `/api/courses/2/assignments/7/repos/hw-bob/comments/${other.id}`, { body: 'edited' }), r.res);
    assert.equal(r.get().statusCode, 200);
    assert.equal(store.getComment(other.id).body, 'edited');
  } finally {
    try { fs.unlinkSync(p); } catch { /* ignore */ }
  }
});
