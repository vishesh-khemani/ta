import { computeGrades } from '../../gradebook.mjs';
import { validThresholds } from '../../../public/admin/courses/course/grades/gpa.js';

// How long fetched Canvas data is reused; ?refresh=true skips it.
const CANVAS_TTL_MS = 5 * 60 * 1000;

function courseIdFrom(req, suffix) {
  const m = new URL(req.url, 'http://localhost').pathname.match(new RegExp(`^/api/courses/(\\d+)/${suffix}$`));
  return m ? parseInt(m[1], 10) : NaN;
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString());
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function percentOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

// Grades come from Canvas alone: its assignment groups, weights and scores.
// hw keeps only each course's Canvas course id and GPA thresholds.
export class GradesHandler {
  constructor({ isAdmin, getCourse, getGradeSettings, setGradeSettings, canvasClient = null, canvasUrl = null, now = () => Date.now() }) {
    this._isAdmin = isAdmin;
    this._getCourse = getCourse;
    this._getGradeSettings = getGradeSettings;
    this._setGradeSettings = setGradeSettings;
    this._canvas = canvasClient;
    this._canvasUrl = canvasUrl;
    this._now = now;
    this._cache = new Map(); // canvas course id -> { data, fetchedAt }
  }

  grades() {
    return (req, res) => this._grades(req, res).catch(err => send(res, 500, { error: err.message }));
  }

  saveSettings() {
    return (req, res) => this._saveSettings(req, res).catch(err => send(res, 500, { error: err.message }));
  }

  async _fetchCanvas(canvasCourseId, refresh) {
    const hit = this._cache.get(canvasCourseId);
    if (!refresh && hit && this._now() - hit.fetchedAt < CANVAS_TTL_MS) return hit;
    const [course, groups, enrollments, submissions] = await Promise.all([
      this._canvas.getCourse(canvasCourseId),
      this._canvas.listAssignmentGroups(canvasCourseId),
      this._canvas.listStudentEnrollments(canvasCourseId),
      this._canvas.listSubmissionsByStudent(canvasCourseId),
    ]);
    const entry = { data: { course, groups, enrollments, submissions }, fetchedAt: this._now() };
    this._cache.set(canvasCourseId, entry);
    return entry;
  }

  async _grades(req, res) {
    if (!this._isAdmin(req)) return send(res, 403, { error: 'forbidden' });
    const id = courseIdFrom(req, 'grades');
    if (!Number.isFinite(id)) return send(res, 400, { error: 'invalid id' });
    if (!this._getCourse(id)) return send(res, 404, { error: 'course not found' });

    const settings = this._getGradeSettings(id);
    const base = { settings, canvasConfigured: !!this._canvas, canvasUrl: this._canvasUrl };
    if (!this._canvas || !settings.canvas_course_id) return send(res, 200, base);

    const refresh = new URL(req.url, 'http://localhost').searchParams.get('refresh') === 'true';
    let fetched;
    try {
      fetched = await this._fetchCanvas(settings.canvas_course_id, refresh);
    } catch (err) {
      console.error(`[canvas] course ${settings.canvas_course_id}: ${err.message}`);
      return send(res, 200, { ...base, error: err.message });
    }
    const { course, groups, enrollments, submissions } = fetched.data;

    // A student enrolled in several sections has one enrollment per section.
    const students = new Map();
    for (const e of enrollments) {
      const userId = String(e.user_id ?? e.user?.id);
      if (!students.has(userId)) students.set(userId, e);
    }
    const submissionsByUser = new Map(submissions.map(s => [String(s.user_id), s.submissions ?? []]));
    const weighted = !!course.apply_assignment_group_weights;
    const computed = computeGrades({ groups, weighted, userIds: [...students.keys()], submissionsByUser });

    const rows = [...students.entries()].map(([userId, e]) => {
      const grades = computed.get(userId);
      const canvasTotal = e.grades?.current_score;
      return {
        canvas_user_id: userId,
        name: e.user?.name ?? null,
        sortable_name: e.user?.sortable_name ?? e.user?.name ?? null,
        login_id: e.user?.login_id ?? null,
        groups: grades.groups,
        // Canvas's own current score is what students see; the computed one
        // stands in when Canvas has none to report.
        total: typeof canvasTotal === 'number' ? canvasTotal : grades.total,
      };
    });
    rows.sort((a, b) => (a.sortable_name ?? '').localeCompare(b.sortable_name ?? ''));

    send(res, 200, {
      ...base,
      canvasCourse: { id: String(course.id), name: course.name ?? null, weighted },
      groups: groups
        .slice()
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map(g => ({ id: String(g.id), name: g.name, weight: g.group_weight ?? 0 })),
      students: rows,
      fetchedAt: new Date(fetched.fetchedAt).toISOString(),
    });
  }

  async _saveSettings(req, res) {
    if (!this._isAdmin(req)) return send(res, 403, { error: 'forbidden' });
    const id = courseIdFrom(req, 'grade-settings');
    if (!Number.isFinite(id)) return send(res, 400, { error: 'invalid id' });
    if (!this._getCourse(id)) return send(res, 404, { error: 'course not found' });
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'invalid_body' }); }

    const current = this._getGradeSettings(id);
    let canvasCourseId = current.canvas_course_id;
    if ('canvas_course_id' in body) {
      const raw = body.canvas_course_id == null ? '' : String(body.canvas_course_id).trim();
      if (raw && !/^\d{1,20}$/.test(raw)) return send(res, 400, { error: 'canvas_course_id must be a number' });
      canvasCourseId = raw || null;
    }
    let t2 = current.gpa_threshold_2;
    let t4 = current.gpa_threshold_4;
    if ('gpa_threshold_2' in body) t2 = percentOrNull(body.gpa_threshold_2);
    if ('gpa_threshold_4' in body) t4 = percentOrNull(body.gpa_threshold_4);
    if (Number.isNaN(t2) || Number.isNaN(t4)) return send(res, 400, { error: 'thresholds must be numbers' });
    if ((t2 == null) !== (t4 == null)) return send(res, 400, { error: 'set both thresholds, or neither' });
    if (t2 != null && !validThresholds(t2, t4)) return send(res, 400, { error: 'the 4.0 threshold must be above the 2.0 threshold' });
    if (t2 != null && (t2 < 0 || t4 > 200)) return send(res, 400, { error: 'thresholds must be between 0 and 200' });

    const settings = this._setGradeSettings({ course_id: id, canvas_course_id: canvasCourseId, gpa_threshold_2: t2, gpa_threshold_4: t4 });
    send(res, 200, { settings });
  }
}
