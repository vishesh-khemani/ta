export class HwHandler {
  constructor({ hwUrl, cookiePat, adminUsernames }) {
    this._hwUrl = hwUrl;
    this._cookiePat = cookiePat;
    this._adminUsernames = adminUsernames;
  }

  handle() {
    return async (req, res) => {
      if (!this._requireAdmin(req, res)) return;
      const token = this._extractToken(req);
      const pathname = new URL(req.url, 'http://localhost').pathname;
      try {
        const upstream = await fetch(`${this._hwUrl}${pathname}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const body = await upstream.text();
        res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
        res.end(body);
      } catch {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'hw service unreachable' }));
      }
    };
  }

  _extractToken(req) {
    return (req.headers.authorization ?? '').match(/^Bearer\s+(.+)$/i)?.[1]
      ?? (req.headers.cookie ?? '').match(this._cookiePat)?.[1]
      ?? null;
  }

  _requireAdmin(req, res) {
    if (!this._adminUsernames.has(req.user?.github_username)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'forbidden' }));
      return false;
    }
    return true;
  }
}
