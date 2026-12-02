import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE_MAX_AGE = 8 * 60 * 60; // match JWT expiry

function verifyJWT(token, secret) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [h, p, sig] = parts;
    const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
    const sBuf = Buffer.from(sig), eBuf = Buffer.from(expected);
    if (sBuf.length !== eBuf.length || !timingSafeEqual(sBuf, eBuf)) return null;
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function getTokenFromCookie(req, cookieName) {
  const pattern = new RegExp(`(?:^|;\\s*)${cookieName}=([^;]+)`);
  const match = (req.headers.cookie ?? '').match(pattern);
  return match ? match[1] : null;
}

function getAuthUser(req) {
  const raw = getTokenFromCookie(req, 'auth_user');
  if (!raw) return null;
  try { return decodeURIComponent(raw); } catch { return null; }
}

function getTokenFromBearer(req) {
  const auth = req.headers.authorization ?? '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

function clearTokenCookie(res, cookieName) {
  res.setHeader('Set-Cookie', `${cookieName}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
}

function setTokenCookie(res, cookieName, token) {
  res.setHeader('Set-Cookie', `${cookieName}=${token}; HttpOnly; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`);
}

export function makeAuthMiddleware({ authUrl, authInternalUrl = authUrl, appUrl, jwtSecret, cookieName = 'app_token', publicPathPrefixes = [] }) {
  return async function authMiddleware(req, res) {
    const url = new URL(req.url, 'http://localhost');

    // Switch GitHub account: drop this app's token and send the user through
    // the auth service's account picker, returning to ?return=<path>.
    if (req.method === 'GET' && url.pathname === '/auth/switch') {
      const ret = url.searchParams.get('return') ?? '/';
      const safeReturn = ret.startsWith('/') && !ret.startsWith('//') ? ret : '/';
      const redirectUri = encodeURIComponent(`${appUrl}${safeReturn}`);
      clearTokenCookie(res, cookieName);
      res.writeHead(302, { Location: `${authUrl}/auth/login?switch=1&redirect_uri=${redirectUri}` });
      res.end();
      return true;
    }

    // Public paths bypass auth entirely
    if (publicPathPrefixes.some(p => url.pathname.startsWith(p))) return false;

    // OPTIONS preflight must pass through so CORS headers can be set
    if (req.method === 'OPTIONS') return false;

    // Coming back from auth service with token in URL
    const tokenParam = url.searchParams.get('token');
    if (tokenParam) {
      const user = verifyJWT(tokenParam, jwtSecret);
      if (user) {
        setTokenCookie(res, cookieName, tokenParam);
        url.searchParams.delete('token');
        const cleanUrl = url.pathname + (url.searchParams.size ? `?${url.searchParams}` : '');
        res.writeHead(302, { Location: cleanUrl });
        res.end();
        return true;
      }
    }

    // Valid token in Authorization header (Bearer)
    const bearerToken = getTokenFromBearer(req);
    if (bearerToken) {
      const user = verifyJWT(bearerToken, jwtSecret);
      if (user) {
        req.user = user;
        return false;
      }
    }

    // Valid token in cookie, unless the auth service says a different GitHub
    // user is now signed in (account switched in another app) — then fall
    // through so the user is sent back through auth for a fresh token.
    const cookieToken = getTokenFromCookie(req, cookieName);
    if (cookieToken) {
      const user = verifyJWT(cookieToken, jwtSecret);
      const authUser = getAuthUser(req);
      if (user && (!authUser || authUser === user.github_username)) {
        req.user = user;
        return false;
      }
    }

    // Try auth service SSO fast-path
    try {
      const resp = await fetch(`${authInternalUrl}/api/auth/session`, {
        headers: { Cookie: req.headers.cookie ?? '' },
      });
      if (resp.ok) {
        const { token } = await resp.json();
        const user = verifyJWT(token, jwtSecret);
        if (user) {
          setTokenCookie(res, cookieName, token);
          req.user = user;
          return false;
        }
      }
    } catch {
      // auth service unreachable — fail closed
    }

    // API paths return 401 rather than redirect (avoids breaking fetch calls)
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return true;
    }

    const redirectUri = encodeURIComponent(`${appUrl}${req.url}`);
    res.writeHead(302, { Location: `${authUrl}/auth/login?redirect_uri=${redirectUri}` });
    res.end();
    return true;
  };
}
