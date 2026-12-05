import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Router } from '../server/router.mjs';

function makeRes() {
  let statusCode, body;
  return {
    res: {
      writeHead: (code) => { statusCode = code; },
      end: (b) => { body = b; },
    },
    get: () => ({ statusCode, body }),
  };
}

// ── route matching ─────────────────────────────────────────────────────────────

test('router: matches GET route by method and URL predicate', async () => {
  const router = new Router();
  let called = false;
  router.addRoute('GET', url => url === '/test', () => { called = true; });
  await router.handle({ method: 'GET', url: '/test' }, makeRes().res);
  assert.ok(called);
});

test('router: does not match route with wrong method', async () => {
  const router = new Router();
  let called = false;
  router.addRoute('POST', () => true, () => { called = true; });
  const { res, get } = makeRes();
  await router.handle({ method: 'GET', url: '/test' }, res);
  assert.ok(!called);
  assert.equal(get().statusCode, 404);
});

test('router: does not match when URL predicate returns false', async () => {
  const router = new Router();
  let called = false;
  router.addRoute('GET', () => false, () => { called = true; });
  const { res, get } = makeRes();
  await router.handle({ method: 'GET', url: '/x' }, res);
  assert.ok(!called);
  assert.equal(get().statusCode, 404);
});

test('router: first matching route wins', async () => {
  const router = new Router();
  const calls = [];
  router.addRoute('GET', () => true, () => { calls.push('first'); });
  router.addRoute('GET', () => true, () => { calls.push('second'); });
  await router.handle({ method: 'GET', url: '/x' }, makeRes().res);
  assert.deepEqual(calls, ['first']);
});

test('router: returns 404 with JSON error when no routes match', async () => {
  const router = new Router();
  const { res, get } = makeRes();
  await router.handle({ method: 'GET', url: '/nope' }, res);
  assert.equal(get().statusCode, 404);
  assert.ok(JSON.parse(get().body).error);
});

test('router: handles pipe-separated methods', async () => {
  const router = new Router();
  const hits = [];
  router.addRoute('GET|POST', () => true, (req) => { hits.push(req.method); });
  await router.handle({ method: 'GET', url: '/x' }, makeRes().res);
  await router.handle({ method: 'POST', url: '/x' }, makeRes().res);
  assert.deepEqual(hits, ['GET', 'POST']);
});

test('router: strips query string before passing pathname to URL predicate', async () => {
  const router = new Router();
  let matched = false;
  router.addRoute('GET', url => url === '/search', () => { matched = true; });
  await router.handle({ method: 'GET', url: '/search?q=hello' }, makeRes().res);
  assert.ok(matched);
});

// ── global middleware ──────────────────────────────────────────────────────────

test('router: global middleware runs before route handler', async () => {
  const router = new Router();
  const order = [];
  router.addGlobal(() => { order.push('global'); });
  router.addRoute('GET', () => true, () => { order.push('route'); });
  await router.handle({ method: 'GET', url: '/x' }, makeRes().res);
  assert.deepEqual(order, ['global', 'route']);
});

test('router: global returning truthy stops further processing', async () => {
  const router = new Router();
  let routeCalled = false;
  router.addGlobal(() => true);
  router.addRoute('GET', () => true, () => { routeCalled = true; });
  await router.handle({ method: 'GET', url: '/x' }, makeRes().res);
  assert.ok(!routeCalled);
});

test('router: multiple globals run in order', async () => {
  const router = new Router();
  const order = [];
  router.addGlobal(() => { order.push(1); });
  router.addGlobal(() => { order.push(2); });
  router.addRoute('GET', () => true, () => { order.push(3); });
  await router.handle({ method: 'GET', url: '/x' }, makeRes().res);
  assert.deepEqual(order, [1, 2, 3]);
});

test('router: awaits async global before continuing', async () => {
  const router = new Router();
  const order = [];
  router.addGlobal(async () => { await Promise.resolve(); order.push('global'); });
  router.addRoute('GET', () => true, () => { order.push('route'); });
  await router.handle({ method: 'GET', url: '/x' }, makeRes().res);
  assert.deepEqual(order, ['global', 'route']);
});

// ── health check ──────────────────────────────────────────────────────────────

test('router: /healthz answers 200 before globals and routes run', async () => {
  const router = new Router();
  let globalRan = false;
  router.addGlobal(() => { globalRan = true; return true; });
  const { res, get } = makeRes();
  await router.handle({ method: 'GET', url: '/healthz' }, res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().body, 'ok');
  assert.equal(globalRan, false);
});

test('router: /healthz answers HEAD too', async () => {
  const router = new Router();
  const { res, get } = makeRes();
  await router.handle({ method: 'HEAD', url: '/healthz' }, res);
  assert.equal(get().statusCode, 200);
});
