import { computeGrades } from '../../gradebook.mjs';
import { gpaFor, validThresholds } from '../../../public/grades/gpa.js';
import { classStats, percentileOf, binGpas } from '../../../public/grades/stats.js';

// How long fetched Canvas data is reused; ?refresh=true skips it (admins).
const CANVAS_TTL_MS = 5 * 60 * 1000;
// Students are matched to Canvas through a teacher-only custom gradebook
// column whose title contains this (case-insensitive).
const GITHUB_COLUMN = /github/i;
const GITHUB_COLUMN_TITLE = 'GitHub';
// GitHub's login rules: letters, digits and single hyphens, not at either end.
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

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

// A GitHub column cell may hold "login", "@login" or a profile link.
// Returns the login, or null when the cell isn't one.
export function githubLoginFrom(content) {
  const s = String(content ?? '').trim();
  const fromUrl = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)\/?$/i);
  const login = (fromUrl ? fromUrl[1] : s.replace(/^@/, '')).trim();
  return GITHUB_LOGIN.test(login) ? login : null;
}

function sortedGroups(groups) {
  return groups
    .slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map(g => ({ id: String(g.id), name: g.name, weight: g.group_weight ?? 0 }));
}

// Grades come from Canvas alone: its assignment groups, weights and scores.
// hw keeps only each course's Canvas course id and GPA thresholds.
export class GradesHandler {
  constructor({ isAdmin, getCourse, getGradeSettings, setGpaThresholds, listCourseRolesForUser = () => [], canvasClient = null, canvasUrl = null, now = () => Date.now() }) {
    this._isAdmin = isAdmin;
    this._getCourse = getCourse;
    this._getGradeSettings = getGradeSettings;
    this._setGpaThresholds = setGpaThresholds;
    this._listCourseRolesForUser = listCourseRolesForUser;
    this._canvas = canvasClient;
    this._canvasUrl = canvasUrl;
    this._now = now;
    this._cache = new Map(); // canvas course id -> { data, fetchedAt }
    this._inflight = new Map(); // canvas course id -> Promise of a cache entry
  }

  grades() {
    return (req, res) => this._grades(req, res).catch(err => send(res, 500, { error: err.message }));
  }

  myGrades() {
    return (req, res) => this._myGrades(req, res).catch(err => {
      console.error(`[grades] my-grades: ${err.message}`);
      send(res, 500, { error: 'Could not load grades' });
    });
  }

  saveSettings() {
    return (req, res) => this._saveSettings(req, res).catch(err => send(res, 500, { error: err.message }));
  }

  createGithubColumn() {
    return (req, res) => this._createGithubColumn(req, res).catch(err => send(res, 502, { error: err.message }));
  }

  async _fetchCanvas(canvasCourseId, refresh) {
    const hit = this._cache.get(canvasCourseId);
    if (!refresh && hit && this._now() - hit.fetchedAt < CANVAS_TTL_MS) return hit;
    // Many students opening the page at once share one fetch.
    if (this._inflight.has(canvasCourseId)) return this._inflight.get(canvasCourseId);
    const load = (async () => {
      const githubData = (async () => {
        const columns = await this._canvas.listCustomColumns(canvasCourseId);
        const column = columns.find(c => GITHUB_COLUMN.test(c.title ?? '')) ?? null;
        const entries = column ? await this._canvas.listCustomColumnData(canvasCourseId, column.id) : [];
        return { column: column && { id: String(column.id), title: column.title }, entries };
      })();
      const [course, groups, enrollments, submissions, github] = await Promise.all([
        this._canvas.getCourse(canvasCourseId),
        this._canvas.listAssignmentGroups(canvasCourseId),
        this._canvas.listStudentEnrollments(canvasCourseId),
        this._canvas.listSubmissionsByStudent(canvasCourseId),
        githubData,
      ]);
      const entry = { data: { course, groups, enrollments, submissions, github }, fetchedAt: this._now() };
      this._cache.set(canvasCourseId, entry);
      return entry;
    })();
    this._inflight.set(canvasCourseId, load);
    try {
      return await load;
    } finally {
      this._inflight.delete(canvasCourseId);
    }
  }

  // Active students, one per Canvas user (a student in two sections has two
  // enrollments), with grades computed from all or only posted scores.
  _gradebook(data, { postedOnly }) {
    const { course, groups, enrollments, submissions } = data;
    const students = new Map();
    for (const e of enrollments) {
      const userId = String(e.user_id ?? e.user?.id);
      if (!students.has(userId)) students.set(userId, e);
    }
    const submissionsByUser = new Map(submissions.map(s => [String(s.user_id), s.submissions ?? []]));
    const weighted = !!course.apply_assignment_group_weights;
    const computed = computeGrades({ groups, weighted, userIds: [...students.keys()], submissionsByUser, postedOnly });
    const rows = [...students.entries()].map(([userId, e]) => {
      const grades = computed.get(userId);
      // Canvas's own total is what students see: current_score covers posted
      // scores only, unposted_current_score everything (teachers' view).
      const canvasTotal = postedOnly ? e.grades?.current_score : (e.grades?.unposted_current_score ?? e.grades?.current_score);
      return {
        canvas_user_id: userId,
        name: e.user?.name ?? null,
        sortable_name: e.user?.sortable_name ?? e.user?.name ?? null,
        login_id: e.user?.login_id ?? null,
        groups: grades.groups,
        total: typeof canvasTotal === 'number' ? canvasTotal : grades.total,
      };
    });
    return { course, weighted, groups: sortedGroups(groups), rows };
  }

  // Map(lowercased login -> [canvas user ids]) over active students, plus
  // the problems an admin should fix.
  _githubIndex(data, rows) {
    const byUser = new Map(rows.map(r => [r.canvas_user_id, r]));
    const index = new Map();
    const invalid = new Set();
    for (const { user_id, content } of data.github.entries) {
      const row = byUser.get(String(user_id));
      if (!row || !String(content ?? '').trim()) continue;
      const login = githubLoginFrom(content);
      if (!login) { invalid.add(row.canvas_user_id); continue; }
      const key = login.toLowerCase();
      index.set(key, [...(index.get(key) ?? []), row.canvas_user_id]);
    }
    const linked = new Set([...index.values()].flat());
    const duplicates = [...index.entries()]
      .filter(([, ids]) => ids.length > 1)
      .map(([login, ids]) => ({ login, names: ids.map(id => byUser.get(id).name) }));
    const missing = rows.filter(r => !linked.has(r.canvas_user_id) && !invalid.has(r.canvas_user_id)).map(r => r.name);
    return { index, problems: { invalid: [...invalid].map(id => byUser.get(id).name), duplicates, missing } };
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
    const { course, weighted, groups, rows } = this._gradebook(fetched.data, { postedOnly: false });
    const { index, problems } = this._githubIndex(fetched.data, rows);
    const loginOf = new Map();
    for (const [login, ids] of index) if (ids.length === 1) loginOf.set(ids[0], login);
    rows.sort((a, b) => (a.sortable_name ?? '').localeCompare(b.sortable_name ?? ''));

    send(res, 200, {
      ...base,
      canvasCourse: { id: String(course.id), name: course.name ?? null, weighted },
      groups,
      // github_user only feeds the admin's "preview as student" link.
      students: rows.map(r => ({ ...r, github_user: loginOf.get(r.canvas_user_id) ?? null })),
      github: { column: fetched.data.github.column?.title ?? null, ...problems },
      fetchedAt: new Date(fetched.fetchedAt).toISOString(),
    });
  }

  // A student's own grades and their class's aggregates, never another
  // student's row. Computed here from posted scores only, so nothing a
  // student couldn't see in Canvas leaves the server.
  async _myGrades(req, res) {
    const id = courseIdFrom(req, 'my-grades');
    if (!Number.isFinite(id)) return send(res, 400, { error: 'invalid id' });
    const course = this._getCourse(id);
    if (!course) return send(res, 404, { error: 'course not found' });

    // Admins may preview any student's view with ?user=login.
    const asUser = new URL(req.url, 'http://localhost').searchParams.get('user');
    const admin = this._isAdmin(req);
    const login = admin && asUser ? asUser : req.user?.github_username;
    if (!login) return send(res, 403, { error: 'forbidden' });
    if (!admin && !this._listCourseRolesForUser(login).some(r => r.course_id === id)) {
      return send(res, 403, { error: 'forbidden' });
    }

    const header = { course: { id: course.id, name: course.name ?? null, github_org: course.github_org } };
    const unavailable = (reason, message) => send(res, 200, { ...header, available: false, reason, message });
    const settings = this._getGradeSettings(id);
    if (!this._canvas || !settings.canvas_course_id) {
      return unavailable('not-set-up', 'Grades for this course aren\'t available here yet.');
    }

    let fetched;
    try {
      fetched = await this._fetchCanvas(settings.canvas_course_id, false);
    } catch (err) {
      console.error(`[canvas] course ${settings.canvas_course_id}: ${err.message}`);
      return unavailable('canvas-error', 'Grades couldn\'t be loaded from Canvas right now. Try again later.');
    }
    if (!fetched.data.github.column) {
      return unavailable('no-github-column', 'Your instructor hasn\'t linked GitHub accounts to Canvas for this course yet.');
    }

    const { course: canvasCourse, weighted, groups, rows } = this._gradebook(fetched.data, { postedOnly: true });
    const { index } = this._githubIndex(fetched.data, rows);
    const ids = index.get(login.toLowerCase()) ?? [];
    if (ids.length === 0) {
      return unavailable('not-listed', `Your GitHub account (${login}) isn't listed for this course in Canvas. Ask your instructor to add it.`);
    }
    if (ids.length > 1) {
      return unavailable('ambiguous', `Your GitHub account (${login}) is listed for more than one student in Canvas. Ask your instructor to fix it.`);
    }

    const t2 = settings.gpa_threshold_2;
    const t4 = settings.gpa_threshold_4;
    const hasGpa = validThresholds(t2, t4);
    const gpaOf = r => (hasGpa ? gpaFor(r.total, t2, t4) : null);
    const me = rows.find(r => r.canvas_user_id === ids[0]);
    const totals = rows.map(r => r.total);
    const gpas = rows.map(gpaOf);
    const totalStats = classStats(totals);
    const gpaStats = hasGpa ? classStats(gpas) : null;
    const myGpa = gpaOf(me);

    send(res, 200, {
      ...header,
      available: true,
      canvasCourse: { name: canvasCourse.name ?? null, weighted },
      groups,
      me: { name: me.name, groups: me.groups, total: me.total, gpa: myGpa },
      classStats: {
        groups: Object.fromEntries(groups.map(g => [g.id, classStats(rows.map(r => r.groups[g.id]))])),
        total: totalStats,
        gpa: gpaStats,
      },
      percentile: totalStats.hidden ? null : percentileOf(me.total, totals),
      gpaDistribution: gpaStats && !gpaStats.hidden
        ? { bins: binGpas(gpas).map(({ label, count }) => ({ label, count })), you: myGpa == null ? null : binGpas([myGpa]).find(b => b.count)?.label ?? null }
        : null,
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

    // The Canvas course is part of the course's own settings (PATCH /api/courses/:id).
    const current = this._getGradeSettings(id);
    let t2 = current.gpa_threshold_2;
    let t4 = current.gpa_threshold_4;
    if ('gpa_threshold_2' in body) t2 = percentOrNull(body.gpa_threshold_2);
    if ('gpa_threshold_4' in body) t4 = percentOrNull(body.gpa_threshold_4);
    if (Number.isNaN(t2) || Number.isNaN(t4)) return send(res, 400, { error: 'thresholds must be numbers' });
    if ((t2 == null) !== (t4 == null)) return send(res, 400, { error: 'set both thresholds, or neither' });
    if (t2 != null && !validThresholds(t2, t4)) return send(res, 400, { error: 'the 4.0 threshold must be above the 2.0 threshold' });
    if (t2 != null && (t2 < 0 || t4 > 200)) return send(res, 400, { error: 'thresholds must be between 0 and 200' });

    const settings = this._setGpaThresholds({ course_id: id, gpa_threshold_2: t2, gpa_threshold_4: t4 });
    send(res, 200, { settings });
  }

  // Creates the teacher-only "GitHub" column in the Canvas gradebook.
  async _createGithubColumn(req, res) {
    if (!this._isAdmin(req)) return send(res, 403, { error: 'forbidden' });
    const id = courseIdFrom(req, 'canvas-github-column');
    if (!Number.isFinite(id)) return send(res, 400, { error: 'invalid id' });
    if (!this._getCourse(id)) return send(res, 404, { error: 'course not found' });
    const settings = this._getGradeSettings(id);
    if (!this._canvas || !settings.canvas_course_id) return send(res, 409, { error: 'Set up Canvas and this course\'s Canvas course first' });
    const columns = await this._canvas.listCustomColumns(settings.canvas_course_id);
    const existing = columns.find(c => GITHUB_COLUMN.test(c.title ?? ''));
    if (existing) return send(res, 409, { error: `The Canvas gradebook already has a "${existing.title}" column` });
    const column = await this._canvas.createCustomColumn(settings.canvas_course_id, GITHUB_COLUMN_TITLE);
    this._cache.delete(settings.canvas_course_id);
    send(res, 201, { column: { id: String(column.id), title: column.title } });
  }
}
