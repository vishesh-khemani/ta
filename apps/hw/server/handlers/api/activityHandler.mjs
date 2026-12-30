import {
  THRESHOLDS, summarize, sumBuckets, studentFlags, flagCounts, classContext, isLowActiveTime, unexplainedChars,
} from '../../activityFlags.mjs';

const GITHUB_USER = /^[A-Za-z0-9-]+$/;

// Workspace edit activity for graders: admins, and TAs/teachers of the
// assignment's course. Students never see it (theirs or anyone's).
export class ActivityHandler {
  constructor({ getAssignment, canGrade, workspaceStore }) {
    this._getAssignment = getAssignment;
    this._canGrade = canGrade; // (req, courseId) -> bool
    this._store = workspaceStore;
  }

  // GET /api/assignments/:id/activity?user=<login>
  student() {
    return (req, res) => this._guard(req, res, (assignment, url) => {
      const user = url.searchParams.get('user') ?? '';
      if (!GITHUB_USER.test(user)) return json(res, 400, { error: 'user is required' });
      const key = { assignment_id: assignment.id, github_user: user };
      const buckets = this._store.listActivity(key);
      const saves = this._store.listSaves(key);
      const summary = summarize(sumBuckets(buckets), saves);
      const context = this._context(assignment.id);
      const flags = studentFlags(buckets, saves);
      if (isLowActiveTime(summary, context)) flags.unshift({ type: 'low_active_time', active_ms: summary.active_ms });
      json(res, 200, {
        user, summary, flags, context, thresholds: THRESHOLDS,
        buckets,
        saves: saves.map(s => ({ ...s, unexplained_chars: unexplainedChars(s) })),
      });
    });
  }

  // GET /api/assignments/:id/activity-summary: one row per student with activity.
  summary() {
    return (req, res) => this._guard(req, res, assignment => {
      const students = this._students(assignment.id);
      const context = classContext(students.map(s => s.summary));
      for (const s of students) s.flags.low_active_time = isLowActiveTime(s.summary, context);
      json(res, 200, { students, context, thresholds: THRESHOLDS });
    });
  }

  _students(assignmentId) {
    const { totals, saves } = this._store.assignmentActivity(assignmentId);
    const byUser = new Map();
    const entry = user => {
      if (!byUser.has(user)) byUser.set(user, { totals: null, saves: [] });
      return byUser.get(user);
    };
    for (const t of totals) entry(t.github_user).totals = t;
    for (const s of saves) entry(s.github_user).saves.push(s);
    return [...byUser].map(([github_user, { totals: t, saves: list }]) => ({
      github_user,
      summary: summarize(t, list),
      flags: flagCounts(t, list),
    })).sort((a, b) => a.github_user.localeCompare(b.github_user));
  }

  _context(assignmentId) {
    return classContext(this._students(assignmentId).map(s => s.summary));
  }

  _guard(req, res, fn) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const id = parseInt(url.pathname.split('/')[3], 10);
      const assignment = Number.isFinite(id) ? this._getAssignment(id) : null;
      // 403 for unknown ids too, so non-graders can't probe which exist.
      if (!assignment || !this._canGrade(req, assignment.course_id)) return json(res, 403, { error: 'forbidden' });
      return fn(assignment, url);
    } catch (err) {
      console.error(`[activity] ${req.url}: ${err.stack ?? err.message}`);
      return json(res, 500, { error: 'internal error' });
    }
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
