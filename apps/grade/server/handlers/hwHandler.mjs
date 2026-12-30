export class HwHandler {
  constructor({ hwUrl, cookiePat, access }) {
    this._hwUrl = hwUrl;
    this._cookiePat = cookiePat;
    this._access = access;
  }

  handle() {
    return async (req, res) => {
      const token = this._extractToken(req);
      const { pathname, search } = new URL(req.url, 'http://localhost');
      try {
        const upstream = await fetch(`${this._hwUrl}${pathname}${search}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        let body = await upstream.text();
        // hw lists every course; graders only see the ones they grade.
        if (pathname === '/api/courses' && upstream.ok && !this._access.isAdmin(req)) {
          const ids = await this._access.graderCourseIds(req);
          const data = JSON.parse(body);
          body = JSON.stringify({ ...data, courses: (data.courses ?? []).filter(c => ids.has(String(c.id))) });
        }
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
}
