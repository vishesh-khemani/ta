import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { makeAuthMiddleware, getTokenFromCookie } from '../server/authMiddleware.mjs';

const SECRET = 'test-secret';
const CONFIG = {
  authUrl: 'https://auth.example.com',
  appUrl: 'https://app.example.com',
  jwtSecret: SECRET,
  cookieName: 'app_token',
};

function makeJWT(payload, secret = SECRET, expiresIn = 3600) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + expiresIn })).toString('base64url');
  const sig = createHmac('sha256', secret).update(`${header}.${p}`).digest('base64url');
  return `${header}.${p}.${sig}`;
}

function makeReq({ url = '/', headers = {} } = {}) {
  return { url, headers };
}

function makeRes() {
  const headers = {};
  let statusCode;
  return {
    res: {
      writeHead: (code, h = {}) => { statusCode = code; Object.assign(headers, h); },
      end: () => {},
      setHeader: (k, v) => { headers[k] = v; },
    },
    get: () => ({ statusCode, headers }),
  };
}

// ── ?token= URL param ──────────────────────────────────────────────────────────

test('authMiddleware: valid ?token= sets cookie and redirects to clean URL', async () => {
  const token = makeJWT({ sub: '1', github_username: 'alice' });
  const req = makeReq({ url: `/page?token=${token}` });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  assert.equal(stop, true);
  assert.equal(get().statusCode, 302);
  assert.equal(get().headers.Location, '/page');
  assert.ok(get().headers['Set-Cookie'].startsWith('app_token='));
});

test('authMiddleware: ?token= preserves other query params in redirect', async () => {
  const token = makeJWT({ sub: '1', github_username: 'alice' });
  const req = makeReq({ url: `/page?foo=bar&token=${token}` });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  assert.equal(stop, true);
  assert.equal(get().headers.Location, '/page?foo=bar');
});

test('authMiddleware: invalid ?token= falls through to login redirect', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  const req = makeReq({ url: '/page?token=bad.token.here' });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  global.fetch = origFetch;
  assert.equal(stop, true);
  assert.ok(get().headers.Location.startsWith('https://auth.example.com/auth/login'));
});

// ── Bearer token ──────────────────────────────────────────────────────────────

test('authMiddleware: valid Bearer token authenticates and sets req.user', async () => {
  const token = makeJWT({ sub: '1', github_username: 'alice' });
  const req = makeReq({ url: '/', headers: { authorization: `Bearer ${token}` } });
  const { res } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  assert.equal(stop, false);
  assert.equal(req.user.github_username, 'alice');
});

test('authMiddleware: Bearer token signed with wrong secret is rejected', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  const token = makeJWT({ sub: '1', github_username: 'alice' }, 'wrong-secret');
  const req = makeReq({ url: '/', headers: { authorization: `Bearer ${token}` } });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  global.fetch = origFetch;
  assert.equal(stop, true);
  assert.equal(get().statusCode, 302);
});

// ── cookie token ──────────────────────────────────────────────────────────────

test('authMiddleware: valid cookie token authenticates and sets req.user', async () => {
  const token = makeJWT({ sub: '2', github_username: 'bob' });
  const req = makeReq({ url: '/', headers: { cookie: `app_token=${token}` } });
  const { res } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  assert.equal(stop, false);
  assert.equal(req.user.github_username, 'bob');
});

test('authMiddleware: cookie with correct name is found among multiple cookies', async () => {
  const token = makeJWT({ sub: '2', github_username: 'bob' });
  const req = makeReq({ url: '/', headers: { cookie: `other=x; app_token=${token}; another=y` } });
  const { res } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  assert.equal(stop, false);
  assert.equal(req.user.github_username, 'bob');
});

test('authMiddleware: expired cookie token is rejected', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  const token = makeJWT({ sub: '2', github_username: 'bob' }, SECRET, -10);
  const req = makeReq({ url: '/', headers: { cookie: `app_token=${token}` } });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  global.fetch = origFetch;
  assert.equal(stop, true);
  assert.equal(get().statusCode, 302);
});

test('authMiddleware: default cookieName is app_token', async () => {
  const token = makeJWT({ sub: '3', github_username: 'carol' });
  const mid = makeAuthMiddleware({ authUrl: 'https://auth.example.com', appUrl: 'https://app.example.com', jwtSecret: SECRET });
  const req = makeReq({ url: '/', headers: { cookie: `app_token=${token}` } });
  const { res } = makeRes();
  const stop = await mid(req, res);
  assert.equal(stop, false);
  assert.equal(req.user.github_username, 'carol');
});

// ── SSO fast-path ─────────────────────────────────────────────────────────────

test('authMiddleware: SSO fast-path sets cookie and authenticates when auth service responds', async () => {
  const token = makeJWT({ sub: '4', github_username: 'dave' });
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ token }) });
  const req = makeReq({ url: '/' });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  global.fetch = origFetch;
  assert.equal(stop, false);
  assert.equal(req.user.github_username, 'dave');
  assert.ok(get().headers['Set-Cookie'].startsWith('app_token='));
});

test('authMiddleware: SSO fast-path forwards the request cookie to auth service', async () => {
  let capturedHeaders;
  const origFetch = global.fetch;
  global.fetch = async (_url, opts) => { capturedHeaders = opts.headers; return { ok: false }; };
  const req = makeReq({ url: '/', headers: { cookie: 'auth_session=abc123' } });
  const { res } = makeRes();
  await makeAuthMiddleware(CONFIG)(req, res);
  global.fetch = origFetch;
  assert.equal(capturedHeaders.Cookie, 'auth_session=abc123');
});

test('authMiddleware: SSO fast-path fails closed when auth service is unreachable', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => { throw new Error('ECONNREFUSED'); };
  const req = makeReq({ url: '/protected' });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  global.fetch = origFetch;
  assert.equal(stop, true);
  assert.equal(get().statusCode, 302);
  assert.ok(get().headers.Location.startsWith('https://auth.example.com/auth/login'));
});

// ── unauthenticated redirect ──────────────────────────────────────────────────

test('authMiddleware: unauthenticated request redirects to login with redirect_uri', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  const req = makeReq({ url: '/my-page' });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  global.fetch = origFetch;
  assert.equal(stop, true);
  assert.equal(get().statusCode, 302);
  const loc = get().headers.Location;
  assert.ok(loc.startsWith('https://auth.example.com/auth/login?redirect_uri='));
  assert.ok(loc.includes(encodeURIComponent('https://app.example.com/my-page')));
});

// ── publicPathPrefixes ────────────────────────────────────────────────────────

test('authMiddleware: publicPathPrefixes bypasses auth entirely', async () => {
  const mid = makeAuthMiddleware({ ...CONFIG, publicPathPrefixes: ['/show/'] });
  const req = makeReq({ url: '/show/foo' });
  const { res } = makeRes();
  const stop = await mid(req, res);
  assert.equal(stop, false);
  assert.equal(req.user, undefined);
});

test('authMiddleware: non-matching path is still protected', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  const mid = makeAuthMiddleware({ ...CONFIG, publicPathPrefixes: ['/show/'] });
  const req = makeReq({ url: '/protected' });
  const { res, get } = makeRes();
  const stop = await mid(req, res);
  global.fetch = origFetch;
  assert.equal(stop, true);
  assert.equal(get().statusCode, 302);
});

// ── OPTIONS pass-through ──────────────────────────────────────────────────────

test('authMiddleware: OPTIONS request passes through without auth', async () => {
  const req = { url: '/api/data', headers: {}, method: 'OPTIONS' };
  const { res } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  assert.equal(stop, false);
});

// ── API path 401 ──────────────────────────────────────────────────────────────

test('authMiddleware: unauthenticated /api/ request returns 401 not redirect', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  const req = makeReq({ url: '/api/data' });
  const { res, get } = makeRes();
  const stop = await makeAuthMiddleware(CONFIG)(req, res);
  global.fetch = origFetch;
  assert.equal(stop, true);
  assert.equal(get().statusCode, 401);
});

// ── authInternalUrl ───────────────────────────────────────────────────────────

test('authMiddleware: SSO fast-path uses authInternalUrl when provided', async () => {
  let capturedUrl;
  const origFetch = global.fetch;
  global.fetch = async (url) => { capturedUrl = url; return { ok: false }; };
  const mid = makeAuthMiddleware({ ...CONFIG, authInternalUrl: 'http://internal:3003' });
  const req = makeReq({ url: '/' });
  const { res } = makeRes();
  await mid(req, res);
  global.fetch = origFetch;
  assert.ok(capturedUrl.startsWith('http://internal:3003'));
});

// ── getTokenFromCookie ────────────────────────────────────────────────────────

test('getTokenFromCookie: extracts named token from cookie header', () => {
  const req = makeReq({ headers: { cookie: 'other=x; poll_token=mytoken; more=y' } });
  assert.equal(getTokenFromCookie(req, 'poll_token'), 'mytoken');
});

test('getTokenFromCookie: returns null when cookie not present', () => {
  const req = makeReq({ headers: { cookie: 'other=x' } });
  assert.equal(getTokenFromCookie(req, 'poll_token'), null);
});

// ── /auth/switch ──────────────────────────────────────────────────────────────

test('authMiddleware: /auth/switch clears cookie and redirects to auth with switch=1', async () => {
  const mid = makeAuthMiddleware(CONFIG);
  const { res, get } = makeRes();
  const token = makeJWT({ github_username: 'alice' });
  const handled = await mid({ method: 'GET', url: '/auth/switch?return=%2Fcourse%3Fid%3D1', headers: { cookie: `app_token=${token}` } }, res);
  assert.equal(handled, true);
  const { statusCode, headers } = get();
  assert.equal(statusCode, 302);
  assert.match(headers['Set-Cookie'], /^app_token=;.*Max-Age=0/);
  const loc = new URL(headers.Location);
  assert.equal(loc.origin + loc.pathname, 'https://auth.example.com/auth/login');
  assert.equal(loc.searchParams.get('switch'), '1');
  assert.equal(loc.searchParams.get('redirect_uri'), 'https://app.example.com/course?id=1');
});

test('authMiddleware: /auth/switch ignores off-site return paths', async () => {
  const mid = makeAuthMiddleware(CONFIG);
  const { res, get } = makeRes();
  await mid({ method: 'GET', url: '/auth/switch?return=//evil.com', headers: {} }, res);
  const loc = new URL(get().headers.Location);
  assert.equal(loc.searchParams.get('redirect_uri'), 'https://app.example.com/');
});

// ── auth_user (account switched in another app) ───────────────────────────────

test('authMiddleware: cookie token passes when auth_user matches', async () => {
  const mid = makeAuthMiddleware(CONFIG);
  const { res } = makeRes();
  const token = makeJWT({ github_username: 'alice' });
  const req = makeReq({ url: '/page', headers: { cookie: `app_token=${token}; auth_user=alice` } });
  assert.equal(await mid(req, res), false);
  assert.equal(req.user.github_username, 'alice');
});

test('authMiddleware: cookie token for a different user than auth_user redirects to auth', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  try {
    const mid = makeAuthMiddleware(CONFIG);
    const { res, get } = makeRes();
    const token = makeJWT({ github_username: 'alice' });
    const req = makeReq({ url: '/page', headers: { cookie: `app_token=${token}; auth_user=bob` } });
    assert.equal(await mid(req, res), true);
    assert.equal(req.user, undefined);
    assert.equal(get().statusCode, 302);
    assert.match(get().headers.Location, /^https:\/\/auth\.example\.com\/auth\/login\?redirect_uri=/);
  } finally {
    global.fetch = origFetch;
  }
});

test('authMiddleware: stale cookie token on an API path returns 401', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  try {
    const mid = makeAuthMiddleware(CONFIG);
    const { res, get } = makeRes();
    const token = makeJWT({ github_username: 'alice' });
    assert.equal(await mid(makeReq({ url: '/api/x', headers: { cookie: `app_token=${token}; auth_user=bob` } }), res), true);
    assert.equal(get().statusCode, 401);
  } finally {
    global.fetch = origFetch;
  }
});
