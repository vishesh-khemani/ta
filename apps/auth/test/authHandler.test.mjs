import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { DB } from '../server/state/database/db.mjs';
import { UsersState } from '../server/state/users/usersState.mjs';
import { AuthHandler } from '../server/handlers/api/auth/authHandler.mjs';

const JWT_SECRET = 'test-secret';

function makeDb() {
  const db = new DB(':memory:');
  db.createTables();
  return db;
}

function makeSessionState({ username = null, consumeResult = null } = {}) {
  return {
    getUserSession: () => username,
    createOAuthState: (_redirect_uri) => 'test-state-token',
    consumeOAuthState: (_state) => consumeResult,
    createUserSession: (_username) => 'test-session-id',
    deleteUserSession: (_sessionId) => {},
  };
}

function makeRedirectRes() {
  let statusCode, location, cookie;
  return {
    res: {
      writeHead: (code, headers) => { statusCode = code; location = headers?.Location; },
      end: () => {},
      setHeader: (k, v) => { if (k === 'Set-Cookie') cookie = v; },
    },
    getRedirect: () => ({ statusCode, location, cookie }),
  };
}

function makeHandler({ sessionState, db, jwtSecret = JWT_SECRET, adminUsernames, cookieDomain } = {}) {
  const localDb = db ?? makeDb();
  let captured;
  const resCreator = (status, body) => { captured = { status, body }; };
  const handler = new AuthHandler({
    sessionState: sessionState ?? makeSessionState(),
    usersState: new UsersState(localDb),
    jwtSecret,
    ghClientId: 'gh-id',
    ghClientSecret: 'gh-secret',
    reqParser: () => Promise.resolve({}),
    resCreator,
    ...(adminUsernames !== undefined && { adminUsernames }),
    ...(cookieDomain !== undefined && { cookieDomain }),
  });
  return { handler, db: localDb, getResult: () => captured };
}

// ── _login ────────────────────────────────────────────────────────────────────

test('login: redirects to GitHub when no session cookie', async () => {
  const { handler } = makeHandler();
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: '' }, url: '/auth/login?redirect_uri=/app' }, res);
  const { statusCode, location } = getRedirect();
  assert.equal(statusCode, 302);
  assert.ok(location.startsWith('https://github.com/login/oauth/authorize'));
  assert.ok(location.includes('client_id=gh-id'));
});

test('login: redirects to GitHub when cookie present but session not found', async () => {
  const { handler } = makeHandler({ sessionState: makeSessionState({ username: null }) });
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: 'auth_session=unknown' }, url: '/auth/login?redirect_uri=/app' }, res);
  assert.ok(getRedirect().location.startsWith('https://github.com/login/oauth/authorize'));
});

test('login: redirects to GitHub when session found but user not in DB', async () => {
  const { handler } = makeHandler({ sessionState: makeSessionState({ username: 'ghost' }) });
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: 'auth_session=sess1' }, url: '/auth/login?redirect_uri=/app' }, res);
  assert.ok(getRedirect().location.startsWith('https://github.com/login/oauth/authorize'));
});

test('login: SSO fast path — redirects to redirect_uri with JWT when user is in DB', async () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice GH', null);
  const { handler } = makeHandler({ sessionState: makeSessionState({ username: 'alice' }), db });
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: 'auth_session=sess1' }, url: '/auth/login?redirect_uri=/app' }, res);
  const { statusCode, location } = getRedirect();
  assert.equal(statusCode, 302);
  assert.ok(location.startsWith('/app?token='));
  const token = location.split('?token=')[1];
  const payload = jwt.verify(token, JWT_SECRET);
  assert.equal(payload.github_username, 'alice');
});

test('login: appends token with & when redirect_uri already has query params', async () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice', null);
  const { handler } = makeHandler({ sessionState: makeSessionState({ username: 'alice' }), db });
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: 'auth_session=sess1' }, url: '/auth/login?redirect_uri=/app%3Ffoo%3Dbar' }, res);
  assert.ok(getRedirect().location.includes('&token='));
});

// ── _session ──────────────────────────────────────────────────────────────────

test('session: returns 401 when no cookie', () => {
  const { handler, getResult } = makeHandler();
  handler._session({ headers: { cookie: '' }, url: '/api/auth/session' }, null);
  assert.equal(getResult().status, 401);
});

test('session: returns 401 when session not found', () => {
  const { handler, getResult } = makeHandler({ sessionState: makeSessionState({ username: null }) });
  handler._session({ headers: { cookie: 'auth_session=unknown' }, url: '/api/auth/session' }, null);
  assert.equal(getResult().status, 401);
});

test('session: returns 401 when session found but user not in DB', () => {
  const { handler, getResult } = makeHandler({ sessionState: makeSessionState({ username: 'ghost' }) });
  handler._session({ headers: { cookie: 'auth_session=sess1' }, url: '/api/auth/session' }, null);
  assert.equal(getResult().status, 401);
});

test('session: returns 200 with user and token when session is valid', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice', 'https://example.com/avatar.png');
  const { handler, getResult } = makeHandler({ sessionState: makeSessionState({ username: 'alice' }), db });
  handler._session({ headers: { cookie: 'auth_session=sess1' }, url: '/api/auth/session' }, null);
  const { status, body } = getResult();
  assert.equal(status, 200);
  assert.equal(body.user.github_username, 'alice');
  assert.equal(body.user.github_name, 'Alice');
  assert.ok(typeof body.token === 'string');
});

test('session: JWT payload contains correct sub and github_username', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice', null);
  const { handler, getResult } = makeHandler({ sessionState: makeSessionState({ username: 'alice' }), db });
  handler._session({ headers: { cookie: 'auth_session=sess1' }, url: '/api/auth/session' }, null);
  const { token } = getResult().body;
  const payload = jwt.verify(token, JWT_SECRET);
  assert.equal(payload.sub, 'u1');
  assert.equal(payload.github_username, 'alice');
});

// ── _logout ───────────────────────────────────────────────────────────────────

test('logout: returns 200 with ok:true and clears cookie', () => {
  let deletedSession;
  const sessionState = {
    ...makeSessionState(),
    deleteUserSession: (id) => { deletedSession = id; },
  };
  const { handler, getResult } = makeHandler({ sessionState });
  let setCookieHeader;
  const res = {
    setHeader: (k, v) => { if (k === 'Set-Cookie') setCookieHeader = v; },
  };
  handler._logout({ headers: { cookie: 'auth_session=sess1' }, url: '/api/auth/logout' }, res);
  assert.equal(getResult().status, 200);
  assert.equal(getResult().body.ok, true);
  assert.ok([].concat(setCookieHeader).some(c => c.startsWith('auth_session=;') && c.includes('Max-Age=0')));
  assert.equal(deletedSession, 'sess1');
});

test('logout: works when no session cookie is present', () => {
  const { handler, getResult } = makeHandler();
  const res = { setHeader: () => {} };
  handler._logout({ headers: { cookie: '' }, url: '/api/auth/logout' }, res);
  assert.equal(getResult().status, 200);
  assert.equal(getResult().body.ok, true);
});

// ── _callback ─────────────────────────────────────────────────────────────────

test('callback: returns 400 text when state is invalid', async () => {
  const { handler } = makeHandler({ sessionState: makeSessionState({ consumeResult: null }) });
  let statusCode, body;
  const res = {
    writeHead: (code) => { statusCode = code; },
    end: (b) => { body = b; },
    setHeader: () => {},
  };
  await handler._callback({ headers: { cookie: '' }, url: '/auth/callback?code=c&state=bad' }, res);
  assert.equal(statusCode, 400);
  assert.ok(body.includes('Invalid'));
});

// ── adminUsernames / is_admin ─────────────────────────────────────────────────

test('is_admin: JWT includes is_admin:true for admin username', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice', null);
  const { handler, getResult } = makeHandler({
    sessionState: makeSessionState({ username: 'alice' }),
    db,
    adminUsernames: new Set(['alice']),
  });
  handler._session({ headers: { cookie: 'auth_session=sess1' }, url: '/api/auth/session' }, null);
  const payload = jwt.verify(getResult().body.token, JWT_SECRET);
  assert.equal(payload.is_admin, true);
});

test('is_admin: JWT omits is_admin for non-admin username', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice', null);
  const { handler, getResult } = makeHandler({
    sessionState: makeSessionState({ username: 'alice' }),
    db,
    adminUsernames: new Set(['bob']),
  });
  handler._session({ headers: { cookie: 'auth_session=sess1' }, url: '/api/auth/session' }, null);
  const payload = jwt.verify(getResult().body.token, JWT_SECRET);
  assert.equal(payload.is_admin, undefined);
});

test('is_admin: JWT omits is_admin when adminUsernames is empty', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice', null);
  const { handler, getResult } = makeHandler({
    sessionState: makeSessionState({ username: 'alice' }),
    db,
    adminUsernames: new Set(),
  });
  handler._session({ headers: { cookie: 'auth_session=sess1' }, url: '/api/auth/session' }, null);
  const payload = jwt.verify(getResult().body.token, JWT_SECRET);
  assert.equal(payload.is_admin, undefined);
});

test('callback: redirects with token after successful OAuth', async () => {
  const db = makeDb();
  const sessionState = makeSessionState({
    consumeResult: { redirect_uri: 'http://localhost:5000/after' },
  });
  sessionState.createUserSession = () => 'new-session-id';

  const { handler } = makeHandler({ sessionState, db });
  handler._exchangeCode = async () => 'access-token';
  handler._fetchGitHubUser = async () => ({ login: 'alice', name: 'Alice GH', avatar_url: null });

  let statusCode, location, cookie;
  const res = {
    writeHead: (code, headers) => { statusCode = code; location = headers?.Location; },
    end: () => {},
    setHeader: (k, v) => { if (k === 'Set-Cookie') cookie = v; },
  };

  await handler._callback({ headers: { cookie: '' }, url: '/auth/callback?code=c&state=valid' }, res);

  assert.equal(statusCode, 302);
  assert.ok(location.startsWith('http://localhost:5000/after?token='));
  assert.ok([].concat(cookie).some(c => c.includes('auth_session=new-session-id')));
  const payload = jwt.verify(location.split('?token=')[1], JWT_SECRET);
  assert.equal(payload.github_username, 'alice');
  assert.ok(db.getUser('alice'), 'user was created in DB');
});

// ── switch account ────────────────────────────────────────────────────────────

test('login: switch=1 skips existing session and asks GitHub for account picker', async () => {
  const db = makeDb();
  const usersState = new UsersState(db);
  usersState.upsertUser({ id: 1, login: 'alice', name: 'Alice', avatar_url: null });
  const { handler } = makeHandler({ db, sessionState: makeSessionState({ username: 'alice' }) });
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: 'auth_session=sess1' }, url: '/auth/login?switch=1&redirect_uri=/app' }, res);
  const { statusCode, location } = getRedirect();
  assert.equal(statusCode, 302);
  assert.ok(location.startsWith('https://github.com/login/oauth/authorize'));
  assert.match(location, /prompt=select_account/);
});

test('login: normal login does not force account picker', async () => {
  const { handler } = makeHandler();
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: '' }, url: '/auth/login?redirect_uri=/app' }, res);
  assert.doesNotMatch(getRedirect().location, /prompt=/);
});

// ── auth_user parent-domain cookie ────────────────────────────────────────────

test('login: existing session refreshes auth_user cookie on the parent domain', async () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice GH', null);
  const { handler } = makeHandler({ db, cookieDomain: '.example.com', sessionState: makeSessionState({ username: 'alice' }) });
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: 'auth_session=sess1' }, url: '/auth/login?redirect_uri=/app' }, res);
  const { cookie } = getRedirect();
  assert.match(cookie, /^auth_user=alice;/);
  assert.match(cookie, /Domain=\.example\.com/);
});

test('login: no auth_user cookie when cookieDomain is unset', async () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice GH', null);
  const { handler } = makeHandler({ db, sessionState: makeSessionState({ username: 'alice' }) });
  const { res, getRedirect } = makeRedirectRes();
  await handler._login({ headers: { cookie: 'auth_session=sess1' }, url: '/auth/login?redirect_uri=/app' }, res);
  assert.equal(getRedirect().cookie, undefined);
});

test('logout: clears auth_user cookie on the parent domain', () => {
  const { handler } = makeHandler({ cookieDomain: '.example.com' });
  let setCookieHeader;
  handler._logout({ headers: { cookie: 'auth_session=sess1' }, url: '/api/auth/logout' }, { setHeader: (k, v) => { setCookieHeader = v; } });
  assert.ok(setCookieHeader.some(c => /^auth_user=;.*Domain=\.example\.com.*Max-Age=0/.test(c)));
});
