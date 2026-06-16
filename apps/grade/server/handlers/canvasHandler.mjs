export class CanvasHandler {
  constructor({ hwUrl, canvasApiUrl, canvasApiToken, cookiePat, adminUsernames, commentStore, cloneStore }) {
    this._hwUrl = hwUrl;
    this._canvasApiUrl = canvasApiUrl;
    this._canvasApiToken = canvasApiToken;
    this._cookiePat = cookiePat;
    this._adminUsernames = adminUsernames;
    this._commentStore = commentStore;
    this._cloneStore = cloneStore;
  }

  getSettings() {
    return (req, res) => {
      if (!this._requireAdmin(req, res)) return;
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/canvas-grades$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      const canvas_assignment_id = this._commentStore.getCanvasAssignmentId(courseId, assignmentId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ canvas_assignment_id }));
    };
  }

  putSettings() {
    return async (req, res) => {
      if (!this._requireAdmin(req, res)) return;
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/canvas-grades$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      let body;
      try { body = await readBody(req); } catch { body = {}; }
      const { canvas_assignment_id } = body;
      if (!canvas_assignment_id || typeof canvas_assignment_id !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'canvas_assignment_id is required' }));
        return;
      }
      this._commentStore.setCanvasAssignmentId(courseId, assignmentId, canvas_assignment_id.trim());
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ canvas_assignment_id: canvas_assignment_id.trim() }));
    };
  }

  postScores() {
    return async (req, res) => {
      if (!this._requireAdmin(req, res)) return;

      if (!this._canvasApiUrl || !this._canvasApiToken) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'CANVAS_API_URL and CANVAS_API_TOKEN are not configured' }));
        return;
      }

      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/canvas-grades$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;

      const canvasAssignmentId = this._commentStore.getCanvasAssignmentId(courseId, assignmentId);
      if (!canvasAssignmentId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'No Canvas assignment ID configured for this assignment' }));
        return;
      }

      const token = this._extractToken(req);
      const authHeader = token ? { Authorization: `Bearer ${token}` } : {};

      let course, assignments, people;
      try {
        const [courseRes, assignmentsRes, peopleRes] = await Promise.all([
          fetch(`${this._hwUrl}/api/courses/${courseId}`, { headers: authHeader }),
          fetch(`${this._hwUrl}/api/courses/${courseId}/assignments`, { headers: authHeader }),
          fetch(`${this._hwUrl}/api/assignments/${assignmentId}`, { headers: authHeader }),
        ]);
        if (!courseRes.ok) throw new Error('Failed to fetch course');
        if (!assignmentsRes.ok) throw new Error('Failed to fetch assignments');
        if (!peopleRes.ok) throw new Error('Failed to fetch people');
        ({ course } = await courseRes.json());
        ({ assignments } = await assignmentsRes.json());
        ({ people } = await peopleRes.json());
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }

      const { canvas_course_id: canvasCourseId } = course;
      if (!canvasCourseId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Course has no canvas_course_id' }));
        return;
      }

      const assignment = assignments.find(a => String(a.id) === assignmentId);
      if (!assignment) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Assignment not found' }));
        return;
      }

      const repoPrefix = assignment.repo_prefix ?? '';
      const filePoints = this._commentStore.getFilePoints(courseId, assignmentId);
      const scoreRows = this._commentStore.getScores(courseId, assignmentId);

      if (filePoints.length === 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'No file points configured - scores cannot be calculated' }));
        return;
      }

      const scoresMap = new Map();
      for (const { repo, file_path, delta } of scoreRows) {
        if (!scoresMap.has(repo)) scoresMap.set(repo, new Map());
        scoresMap.get(repo).set(file_path, delta);
      }

      const clonedRepos = new Set(
        this._cloneStore ? this._cloneStore.listCloned(courseId, assignmentId).map(r => r.repo) : []
      );

      const students = people.filter(p => p.github_user && p.canvas_user_id);

      const settled = await Promise.allSettled(
        students.map(async (person) => {
          const repo = repoPrefix ? `${repoPrefix}-${person.github_user}` : person.github_user;
          let totalScore = 0;
          if (clonedRepos.has(repo)) {
            for (const { file_path, total_points } of filePoints) {
              const delta = scoresMap.get(repo)?.get(file_path) ?? 0;
              totalScore += total_points + delta;
            }
          }

          const url = `${this._canvasApiUrl}/api/v1/courses/${canvasCourseId}/assignments/${canvasAssignmentId}/submissions/${person.canvas_user_id}`;
          console.log(`[canvas] PUT ${url} score=${totalScore} repo=${repo}`);
          const canvasRes = await fetch(url, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${this._canvasApiToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ submission: { posted_grade: String(totalScore) } }),
          });
          if (!canvasRes.ok) {
            const errBody = await canvasRes.json().catch(() => ({}));
            console.error(`[canvas] ${canvasRes.status} for ${url}:`, errBody);
            throw new Error(`Canvas API ${canvasRes.status}: ${errBody.message ?? canvasRes.statusText}`);
          }
          return { canvas_user_id: person.canvas_user_id, repo, score: totalScore, status: 'posted' };
        })
      );

      const results = settled.map((r, i) =>
        r.status === 'fulfilled' ? r.value
          : { canvas_user_id: students[i].canvas_user_id, repo: repoPrefix ? `${repoPrefix}-${students[i].github_user}` : students[i].github_user, score: null, status: 'failed', error: r.reason?.message ?? String(r.reason) }
      );

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ results }));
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
