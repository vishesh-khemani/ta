// Who may use the grade app: admins (ADMIN_USERNAMES) everywhere, plus
// per-course graders as reported by hw (roster role TA or Teacher). hw is the
// source of truth for rosters; results are cached briefly per user so browsing
// files doesn't hit hw on every request.
export function makeGraderAccess({ hwUrl, cookiePat, adminUsernames, ttlMs = 30_000, fetchImpl = fetch }) {
  const cache = new Map(); // github_username -> { courseIds: Set<string>, expires }

  function isAdmin(req) {
    return adminUsernames.has(req.user?.github_username);
  }

  function extractToken(req) {
    return (req.headers?.authorization ?? '').match(/^Bearer\s+(.+)$/i)?.[1]
      ?? (req.headers?.cookie ?? '').match(cookiePat)?.[1]
      ?? null;
  }

  async function graderCourseIds(req) {
    const username = req.user?.github_username;
    if (!username) return new Set();
    const hit = cache.get(username);
    if (hit && hit.expires > Date.now()) return hit.courseIds;
    const token = extractToken(req);
    const res = await fetchImpl(`${hwUrl}/api/grader-courses`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`hw grader-courses ${res.status}`);
    const { courseIds } = await res.json();
    const ids = new Set((courseIds ?? []).map(String));
    cache.set(username, { courseIds: ids, expires: Date.now() + ttlMs });
    return ids;
  }

  // { isAdmin, canGrade } for /api/me. Non-admins get no access while hw is
  // unreachable.
  async function describe(req) {
    if (isAdmin(req)) return { isAdmin: true, canGrade: true };
    try {
      return { isAdmin: false, canGrade: (await graderCourseIds(req)).size > 0 };
    } catch {
      return { isAdmin: false, canGrade: false };
    }
  }

  function deny(res, status = 403, error = 'forbidden') {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error }));
  }

  // Gate for routes under /api/courses/:id/... - admin, or grader of :id.
  function course(handler) {
    return async (req, res) => {
      if (isAdmin(req)) return handler(req, res);
      const m = new URL(req.url, 'http://localhost').pathname.match(/^\/api\/courses\/(\d+)(?:\/|$)/);
      if (!m) return deny(res);
      let ids;
      try {
        ids = await graderCourseIds(req);
      } catch {
        return deny(res, 502, 'hw service unreachable');
      }
      if (!ids.has(m[1])) return deny(res);
      return handler(req, res);
    };
  }

  // Gate for routes without a course id in the path - admin, or grader of any
  // course. The handler (or hw upstream) must enforce the per-course check.
  function anyCourse(handler) {
    return async (req, res) => {
      if (isAdmin(req)) return handler(req, res);
      let ids;
      try {
        ids = await graderCourseIds(req);
      } catch {
        return deny(res, 502, 'hw service unreachable');
      }
      if (ids.size === 0) return deny(res);
      return handler(req, res);
    };
  }

  function admin(handler) {
    return (req, res) => (isAdmin(req) ? handler(req, res) : deny(res));
  }

  return { isAdmin, graderCourseIds, describe, course, anyCourse, admin };
}
