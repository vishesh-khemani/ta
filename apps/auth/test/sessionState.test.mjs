import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionState } from '../server/state/sessions/sessionState.mjs';

// ── createOAuthState / consumeOAuthState ──────────────────────────────────────

test('consumeOAuthState: returns entry with redirect_uri on first call', () => {
  const ss = new SessionState();
  const state = ss.createOAuthState('/target');
  const entry = ss.consumeOAuthState(state);
  assert.equal(entry.redirect_uri, '/target');
});

test('consumeOAuthState: returns null for unknown state', () => {
  const ss = new SessionState();
  assert.equal(ss.consumeOAuthState('bogus'), null);
});

test('consumeOAuthState: returns null on second call (single-use)', () => {
  const ss = new SessionState();
  const state = ss.createOAuthState('/x');
  ss.consumeOAuthState(state);
  assert.equal(ss.consumeOAuthState(state), null);
});

test('consumeOAuthState: returns null for expired state', () => {
  const ss = new SessionState();
  const state = ss.createOAuthState('/x');
  ss.oauthStates.get(state).created_at = Date.now() - 11 * 60 * 1000;
  assert.equal(ss.consumeOAuthState(state), null);
});

// ── createUserSession / getUserSession / deleteUserSession ────────────────────

test('getUserSession: returns github_username after createUserSession', () => {
  const ss = new SessionState();
  const sessionId = ss.createUserSession('alice');
  assert.equal(ss.getUserSession(sessionId), 'alice');
});

test('getUserSession: returns null for unknown session id', () => {
  const ss = new SessionState();
  assert.equal(ss.getUserSession('bogus'), null);
});

test('getUserSession: returns null after deleteUserSession', () => {
  const ss = new SessionState();
  const sessionId = ss.createUserSession('alice');
  ss.deleteUserSession(sessionId);
  assert.equal(ss.getUserSession(sessionId), null);
});
