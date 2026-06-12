import { randomBytes } from 'crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export class SessionState {
  constructor() {
    // OAuth CSRF state tokens: state -> { redirect_uri, created_at }
    this.oauthStates = new Map();
    // Long-lived user sessions (cookie): sessionId -> github_username
    this.userSessions = new Map();
  }

  createOAuthState(redirect_uri) {
    const state = randomBytes(16).toString('hex');
    this.oauthStates.set(state, { redirect_uri, created_at: Date.now() });
    return state;
  }

  consumeOAuthState(state) {
    const entry = this.oauthStates.get(state);
    if (!entry) return null;
    this.oauthStates.delete(state);
    if (Date.now() - entry.created_at > STATE_TTL_MS) return null;
    return entry;
  }

  createUserSession(github_username) {
    const sessionId = randomBytes(32).toString('hex');
    this.userSessions.set(sessionId, github_username);
    return sessionId;
  }

  getUserSession(sessionId) {
    return this.userSessions.get(sessionId) ?? null;
  }

  deleteUserSession(sessionId) {
    this.userSessions.delete(sessionId);
  }
}
