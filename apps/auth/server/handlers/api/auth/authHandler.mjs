import https from 'https';
import jwt from 'jsonwebtoken';
import { Router } from '../../../../../../shared/server/router.mjs';

const JWT_EXPIRY = '8h';
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days

function makeSessionCookie(sessionId) {
  return `auth_session=${sessionId}; HttpOnly; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

function clearSessionCookie() {
  return `auth_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`;
}

// Non-secret cookie on the parent domain naming the signed-in GitHub user, so
// apps on sibling subdomains can notice an account switch and refresh their token.
function makeUserCookie(cookieDomain, username) {
  return `auth_user=${encodeURIComponent(username)}; HttpOnly; Path=/; Domain=${cookieDomain}; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

function clearUserCookie(cookieDomain) {
  return `auth_user=; HttpOnly; Path=/; Domain=${cookieDomain}; Max-Age=0; SameSite=Lax`;
}

function parseSessionCookie(req) {
  const match = (req.headers.cookie ?? '').match(/auth_session=([^;]+)/);
  return match ? match[1] : null;
}

export class AuthHandler {
  constructor({ sessionState, usersState, jwtSecret, ghClientId, ghClientSecret, reqParser, resCreator, adminUsernames = new Set(), cookieDomain = null }) {
    this.cookieDomain = cookieDomain;
    this.sessionState = sessionState;
    this.usersState = usersState;
    this.jwtSecret = jwtSecret;
    this.ghClientId = ghClientId;
    this.ghClientSecret = ghClientSecret;
    this.reqParser = reqParser;
    this.resCreator = resCreator;
    this.adminUsernames = adminUsernames;

    this.router = new Router();
    this.router.addRoute('GET',  url => url.startsWith('/auth/login'),    (req, res) => this._login(req, res));
    this.router.addRoute('GET',  url => url.startsWith('/auth/callback'), (req, res) => this._callback(req, res));
    this.router.addRoute('GET',  url => url === '/api/me',               (req, res) => this._me(req, res));
    this.router.addRoute('GET',  url => url === '/api/auth/session',      (req, res) => this._session(req, res));
    this.router.addRoute('POST', url => url === '/api/auth/logout',       (req, res) => this._logout(req, res));
  }

  handle() {
    return (req, res) => this.router.handle(req, res);
  }

  // GET /auth/login?redirect_uri=<url>[&switch=1]
  // switch=1 skips the existing-session shortcut and asks GitHub to show its
  // account picker, so a different GitHub user can sign in.
  async _login(req, res) {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const redirect_uri = params.get('redirect_uri') ?? '/';
    const switchAccount = params.get('switch') === '1';

    const sessionId = parseSessionCookie(req);
    if (sessionId && !switchAccount) {
      const github_username = this.sessionState.getUserSession(sessionId);
      if (github_username) {
        const user = this.usersState.getUser(github_username);
        if (user) {
          const token = this._issueJWT(github_username, user);
          if (this.cookieDomain) res.setHeader('Set-Cookie', makeUserCookie(this.cookieDomain, github_username));
          const sep = redirect_uri.includes('?') ? '&' : '?';
          res.writeHead(302, { Location: `${redirect_uri}${sep}token=${token}` });
          return res.end();
        }
      }
    }

    const state = this.sessionState.createOAuthState(redirect_uri);
    const ghUrl = `https://github.com/login/oauth/authorize?client_id=${this.ghClientId}&state=${state}&scope=read:user${switchAccount ? '&prompt=select_account' : ''}`;
    res.writeHead(302, { Location: ghUrl });
    res.end();
  }

  // GET /auth/callback?code=...&state=...
  async _callback(req, res) {
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const code = params.get('code');
      const state = params.get('state');

      const entry = this.sessionState.consumeOAuthState(state);
      if (!entry) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('Invalid or expired state token');
      }

      const { redirect_uri } = entry;
      const accessToken = await this._exchangeCode(code);
      const githubUser = await this._fetchGitHubUser(accessToken);

      const user = this.usersState.upsertUser(githubUser);
      const oldSessionId = parseSessionCookie(req);
      if (oldSessionId) this.sessionState.deleteUserSession(oldSessionId);
      const sessionId = this.sessionState.createUserSession(githubUser.login);

      const cookies = [makeSessionCookie(sessionId)];
      if (this.cookieDomain) cookies.push(makeUserCookie(this.cookieDomain, githubUser.login));
      res.setHeader('Set-Cookie', cookies);

      const token = this._issueJWT(githubUser.login, user);
      const sep = redirect_uri.includes('?') ? '&' : '?';
      res.writeHead(302, { Location: `${redirect_uri}${sep}token=${token}` });
      res.end();
    } catch (err) {
      console.error('OAuth callback error:', err);
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Authentication error');
    }
  }

  // GET /api/me
  _me(req, res) {
    const sessionId = parseSessionCookie(req);
    if (!sessionId) return this.resCreator(401, { error: 'No session' }, res);

    const github_username = this.sessionState.getUserSession(sessionId);
    if (!github_username) return this.resCreator(401, { error: 'Invalid or expired session' }, res);

    const user = this.usersState.getUser(github_username);
    if (!user) return this.resCreator(401, { error: 'User not found' }, res);

    this.resCreator(200, { ...user, isAdmin: this.adminUsernames.has(github_username) }, res);
  }

  // GET /api/auth/session
  _session(req, res) {
    const sessionId = parseSessionCookie(req);
    if (!sessionId) return this.resCreator(401, { error: 'No session' }, res);

    const github_username = this.sessionState.getUserSession(sessionId);
    if (!github_username) return this.resCreator(401, { error: 'Invalid or expired session' }, res);

    const user = this.usersState.getUser(github_username);
    if (!user) return this.resCreator(401, { error: 'User not found' }, res);

    const token = this._issueJWT(github_username, user);
    this.resCreator(200, { user, token }, res);
  }

  // POST /api/auth/logout
  _logout(req, res) {
    const sessionId = parseSessionCookie(req);
    if (sessionId) {
      this.sessionState.deleteUserSession(sessionId);
    }
    const cookies = [clearSessionCookie()];
    if (this.cookieDomain) cookies.push(clearUserCookie(this.cookieDomain));
    res.setHeader('Set-Cookie', cookies);
    this.resCreator(200, { ok: true }, res);
  }

  _issueJWT(github_username, user) {
    const payload = {
      sub: user.id,
      github_username,
      github_name: user.github_name ?? null,
      github_avatar_url: user.github_avatar_url ?? null,
    };
    if (this.adminUsernames.size > 0 && this.adminUsernames.has(github_username)) payload.is_admin = true;
    return jwt.sign(payload, this.jwtSecret, { expiresIn: JWT_EXPIRY });
  }

  async _exchangeCode(code) {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify({ client_id: this.ghClientId, client_secret: this.ghClientSecret, code });
      const req = https.request({
        hostname: 'github.com',
        path: '/login/oauth/access_token',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      }, res => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            if (json.error) return reject(new Error(json.error_description ?? json.error));
            resolve(json.access_token);
          } catch (e) { reject(e); }
        });
      });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }

  async _fetchGitHubUser(accessToken) {
    return new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'api.github.com',
        path: '/user',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'User-Agent': 'auth-service', 'Accept': 'application/json' },
      }, res => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
        });
      });
      req.on('error', reject);
      req.end();
    });
  }
}
