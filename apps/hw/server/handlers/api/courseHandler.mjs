import { studentRepoPermission, GITHUB_PERMISSION } from '../../repoPermission.mjs';
import { parseAssignmentSettings, MAX_TIME_LIMIT_MINUTES } from '../../assignmentSettings.mjs';
import { isTimed, computeEndsAt } from '../../attemptTiming.mjs';
import { setupRepo } from '../../setupRepo.mjs';
import { parseCanvasCourseId } from '../../canvasCourseId.mjs';

function parseCollaborators(value) {
  if (!Array.isArray(value)) return [];
  return value.map(u => (typeof u === 'string' ? u.trim() : '')).filter(Boolean);
}

// GitHub logins are case-insensitive.
function isSameGithubUser(a, b) {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

// Roster roles (case-insensitive) that may grade a course in the grade app.
const GRADER_ROLES = new Set(['ta', 'teacher']);

// Students outside the org only get access to their repo once they accept
// GitHub's collaborator invitation. Summarise where a student stands so the
// admin page can show who is stuck.
function summarizeAccess(permission, invitations, githubUser) {
  const invite = invitations.find(inv => isSameGithubUser(inv.invitee?.login, githubUser));
  return {
    access: permission === 'admin' ? 'write' : permission,
    invite: invite ? (invite.expired ? 'expired' : 'pending') : null,
  };
}

function hasAccess(permission, wanted) {
  return wanted === 'push'
    ? permission === 'write' || permission === 'admin'
    : permission === 'read' || permission === 'write' || permission === 'admin';
}

// Roster roles that count as students (an empty role does too).
function isStudentRole(role) {
  return !role || role.toLowerCase() === 'student';
}

// GitHub's login rules: letters, digits and single hyphens, not at either end.
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const MAX_BULK_PEOPLE = 500;
const BULK_ORG_CONCURRENCY = 4;
const MAX_ROLE_LENGTH = 40;

// How long an org's base repository permission is trusted before re-checking.
const ORG_POLICY_TTL_MS = 10 * 60 * 1000;

const TEMPLATE_UPDATE_MESSAGE = 'Push template update';

// The questions branch should only ever hold the template's initial commit and
// our own template-update commits. Anything else (e.g. a student committing to
// questions instead of main) must not be overwritten by a template push.
function isTemplateOwnedCommit(commit) {
  return !commit.parents?.length || commit.message === TEMPLATE_UPDATE_MESSAGE;
}

// PREVIEW sits between UNPUBLISHED and PUBLISHED: the assignment is visible to
// (and acceptable by) only the course's solution_github_user.
// Past PREVIEW, students have accepted and their repos hang off the
// assignment, so deleting it would orphan them. Move it back to PREVIEW first.
const DELETABLE_STATUSES = new Set(['UNPUBLISHED', 'PREVIEW']);

const ALLOWED_TRANSITIONS = {
  UNPUBLISHED: new Set(['PREVIEW']),
  PREVIEW: new Set(['UNPUBLISHED', 'PUBLISHED']),
  PUBLISHED: new Set(['PREVIEW', 'LOCKED']),
  LOCKED: new Set(['PUBLISHED']),
};

export class CourseHandler {
  constructor({ adminUsernames, getCourse, createCourse, listCourses, updateCourse, deleteCourse, setCourseArchived = () => { throw new Error('archiving not configured'); }, setCourseName, addCoursePerson, removeCoursePerson, getCoursePeople, listCourseRolesForUser = () => [], listAssignments, createAssignment, getAssignment, updateAssignment, deleteAssignment, getAssignmentPeople, listStudentAssignments, acceptAssignment, deleteAcceptance, getAcceptance, setAcceptanceUrls, getAssignmentWithCourse, setCourseCollaborators, setCanvasCourseId = null, githubClient = null, editableFiles = null, gradeUrl = null, updateAssignmentSettings = null, isAttemptEnded = () => false, listAttempts = () => [], getAttempt = () => null, setAttemptEndsAt = null, listTimeOverrides = () => [], getTimeOverride = () => null, setTimeOverride = null, deleteTimeOverride = null }) {
    this._admins = adminUsernames;
    this._getCourse = getCourse;
    this._createCourse = createCourse;
    this._listCourses = listCourses;
    this._updateCourse = updateCourse;
    this._deleteCourse = deleteCourse;
    this._setCourseArchived = setCourseArchived;
    this._setCourseName = setCourseName;
    this._addCoursePerson = addCoursePerson;
    this._removeCoursePerson = removeCoursePerson;
    this._getCoursePeople = getCoursePeople;
    this._listCourseRolesForUser = listCourseRolesForUser;
    this._listAssignments = listAssignments;
    this._createAssignment = createAssignment;
    this._getAssignment = getAssignment;
    this._updateAssignment = updateAssignment;
    this._deleteAssignment = deleteAssignment;
    this._getAssignmentPeople = getAssignmentPeople;
    this._listStudentAssignments = listStudentAssignments;
    this._acceptAssignment = acceptAssignment;
    this._deleteAcceptance = deleteAcceptance;
    this._getAcceptance = getAcceptance;
    this._setAcceptanceUrls = setAcceptanceUrls;
    this._getAssignmentWithCourse = getAssignmentWithCourse;
    this._setCourseCollaborators = setCourseCollaborators;
    this._setCanvasCourseId = setCanvasCourseId;
    this._githubClient = githubClient;
    this._editableFiles = editableFiles; // async (user, courseId, assignmentId) -> graded paths, from grade
    this._gradeUrl = gradeUrl;
    this._updateAssignmentSettings = updateAssignmentSettings;
    this._isAttemptEnded = isAttemptEnded; // (assignmentId, githubUser) -> bool, for timed assignments
    this._listAttempts = listAttempts;
    this._getAttempt = getAttempt;
    this._setAttemptEndsAt = setAttemptEndsAt;
    this._listTimeOverrides = listTimeOverrides;
    this._getTimeOverride = getTimeOverride;
    this._setTimeOverride = setTimeOverride;
    this._deleteTimeOverride = deleteTimeOverride;
    this._repoInfoCache = new Map(); // assignmentId -> { data, fetchedAt }
    this._orgPolicyCache = new Map(); // org -> { policy, fetchedAt }
    this._orgPolicyWarned = new Set();
  }

  list() {
    return (req, res) => this._list(req, res);
  }

  getOne() {
    return (req, res) => this._getOne(req, res);
  }

  create() {
    return (req, res) => this._create(req, res);
  }

  update() {
    return (req, res) => this._update(req, res);
  }

  deleteCourse() {
    return (req, res) => this._deleteCourseHandler(req, res);
  }

  archiveCourse() {
    return (req, res) => this._setArchivedHandler(req, res, true);
  }

  unarchiveCourse() {
    return (req, res) => this._setArchivedHandler(req, res, false);
  }

  listPeople() {
    return (req, res) => this._listPeople(req, res);
  }

  getOrgPolicy() {
    return (req, res) => this._getOrgPolicyHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  graderCourses() {
    return (req, res) => this._graderCoursesHandler(req, res);
  }

  listRepos() {
    return (req, res) => this._listRepos(req, res);
  }

  listAssignments() {
    return (req, res) => this._listAssignmentsHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  createAssignment() {
    return (req, res) => this._createAssignmentHandler(req, res);
  }

  getAssignmentDetail() {
    return (req, res) => this._getAssignmentDetailHandler(req, res);
  }

  getAssignmentRepoInfo() {
    return (req, res) => this._getAssignmentRepoInfoHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  resendInvites() {
    return (req, res) => this._resendInvitesHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  updateStaleRepos() {
    return (req, res) => this._updateStaleReposHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  lockAssignment() {
    return (req, res) => this._lockAssignmentHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  unlockAssignment() {
    return (req, res) => this._unlockAssignmentHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  openSolution() {
    return (req, res) => this._openSolutionHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  closeSolution() {
    return (req, res) => this._closeSolutionHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  assignmentSettings() {
    return (req, res) => this._assignmentSettingsHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  listAttemptsRoute() {
    return (req, res) => this._listAttemptsHandler(req, res);
  }

  timeOverride() {
    return (req, res) => this._timeOverrideHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  patchAssignment() {
    return (req, res) => this._patchAssignmentHandler(req, res);
  }

  deleteAssignment() {
    return (req, res) => {
      try {
        this._deleteAssignmentHandler(req, res);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    };
  }

  acceptAssignment() {
    return (req, res) => this._acceptAssignmentHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message, failedStep: err.step ?? null, completedSteps: [] }));
    });
  }

  addPerson() {
    return (req, res) => this._addPersonHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  bulkAddPeople() {
    return (req, res) => this._bulkAddPeopleHandler(req, res).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }

  removePerson() {
    return (req, res) => this._removePersonHandler(req, res);
  }

  _isAdmin(req) {
    return this._admins.has(req.user?.github_username);
  }

  // Course ids the user may grade: every course for admins, otherwise courses
  // where their roster role is in GRADER_ROLES.
  _graderCourseIds(req) {
    if (this._isAdmin(req)) return this._listCourses().map(c => c.id);
    const username = req.user?.github_username;
    if (!username) return [];
    return this._listCourseRolesForUser(username)
      .filter(r => GRADER_ROLES.has((r.role ?? '').toLowerCase()))
      .map(r => r.course_id);
  }

  _canGrade(req, courseId) {
    return this._isAdmin(req) || this._graderCourseIds(req).includes(courseId);
  }

  // For other handlers: may this user grade the course (admin, or its TA/teacher)?
  canGrade(req, courseId) {
    return this._canGrade(req, courseId);
  }

  // Whether the user belongs to a course: admins, anyone on its roster in any
  // role, and its solution user (who previews assignments without a roster row).
  // Only admins belong to an archived course.
  _isInCourse(req, { id, solution_github_user, archived_at }) {
    if (this._isAdmin(req)) return true;
    if (archived_at) return false;
    const username = req.user?.github_username;
    if (!username) return false;
    return isSameGithubUser(solution_github_user, username)
      || this._listCourseRolesForUser(username).some(r => r.course_id === id);
  }

  _graderCoursesHandler(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ isAdmin: this._isAdmin(req), courseIds: this._graderCourseIds(req) }));
  }

  _badCanvasCourse(res) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'canvas_course_id must be a link to the Canvas course or its id' }));
  }

  _forbidden(res) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'forbidden' }));
  }

  _list(req, res) {
    const courses = this._listCourses()
      .filter(c => this._isInCourse(req, c));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ courses }));
  }

  _getOne(req, res) {
    const id = parseInt(new URL(req.url, 'http://localhost').pathname.split('/').pop(), 10);
    if (!this._canGrade(req, id)) return this._forbidden(res);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const course = this._getCourse(id);
    if (!course) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course not found' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ course }));
  }

  _listPeople(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const course = this._getCourse(id);
    if (!course) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course not found' }));
    }
    const people = this._getCoursePeople(id);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ people }));
  }

  // Students who are org members get repo access as soon as they're added as
  // collaborators; outside collaborators must accept an invite per repo. So we
  // invite students to the org once, but only when its base repository
  // permission is 'none': otherwise members could read each other's repos.
  async _orgPolicy(org) {
    const cached = this._orgPolicyCache.get(org);
    if (cached && Date.now() - cached.fetchedAt < ORG_POLICY_TTL_MS) return cached.policy;
    const { default_repository_permission: base = null } = await this._githubClient.getOrg(org);
    const policy = { baseRepoPermission: base, ok: base === 'none' };
    this._orgPolicyCache.set(org, { policy, fetchedAt: Date.now() });
    if (!policy.ok && !this._orgPolicyWarned.has(org)) {
      this._orgPolicyWarned.add(org);
      console.warn(`[org] ${org}: base repository permission is '${base}', not 'none'; sending per-repo invites instead of org invites`);
    }
    return policy;
  }

  // Makes sure a student is in (or invited to) the course's org.
  // Returns 'active', 'pending' or 'skipped' (no GitHub, unsafe org policy,
  // or a GitHub error); never throws.
  async _ensureOrgMember(org, githubUser) {
    if (!this._githubClient || !org || !githubUser) return 'skipped';
    try {
      if (!(await this._orgPolicy(org)).ok) return 'skipped';
      const membership = await this._githubClient.getOrgMembership(org, githubUser);
      if (membership?.state === 'active') return 'active';
      if (membership?.state === 'pending') return 'pending';
      const invited = await this._githubClient.inviteToOrg(org, githubUser);
      return invited?.state === 'active' ? 'active' : 'pending';
    } catch (err) {
      console.error(`[org] ${org}: ${githubUser}: ${err.message}`);
      return 'skipped';
    }
  }

  async _getOrgPolicyHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const course = this._getCourse(id);
    if (!course) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course not found' }));
    }
    let orgPolicy = null;
    if (this._githubClient) {
      try {
        orgPolicy = await this._orgPolicy(course.github_org);
      } catch (err) {
        orgPolicy = { baseRepoPermission: null, ok: false, error: err.message };
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ orgPolicy }));
  }

  async _create(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);

    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid_body' }));
    }

    const { github_org, name, solution_github_user, collaborators } = body;
    if (!github_org || typeof github_org !== 'string' || !github_org.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github_org is required' }));
    }
    const canvasCourseId = parseCanvasCourseId(body.canvas_course_id);
    if (canvasCourseId === undefined) return this._badCanvasCourse(res);

    try {
      const course = this._createCourse({
        github_org: github_org.trim(),
        solution_github_user: solution_github_user?.trim() || null,
      });
      this._setCourseCollaborators({ course_id: course.id, github_users: parseCollaborators(collaborators) });
      if (canvasCourseId) this._setCanvasCourseId?.({ course_id: course.id, canvas_course_id: canvasCourseId });
      if (name && typeof name === 'string' && name.trim()) {
        this._setCourseName({ course_id: course.id, name: name.trim() });
      }
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ course: this._getCourse(course.id) }));
    } catch (err) {
      if (err.code === 'DUPLICATE') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'github_org already exists' }));
      }
      throw err;
    }
  }

  async _listAssignmentsHandler(req, res) {
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const course = this._getCourse(id);
    if (!course) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course not found' }));
    }
    if (this._canGrade(req, id)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ assignments: this._listAssignments(id) }));
    }
    if (!this._isInCourse(req, course)) return this._forbidden(res);
    const githubUser = req.user.github_username;
    const membership = await this._studentOrgMembership(course.github_org, githubUser);
    const assignments = await this._withPendingInvites(this._listStudentAssignments(id, githubUser), githubUser, membership);
    const orgInvite = membership?.state === 'pending'
      ? { org: course.github_org, url: `https://github.com/orgs/${course.github_org}/invitation` }
      : null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ assignments, orgInvite }));
  }

  // The student's membership in the course org, or null when the org isn't
  // set up for org invites or the lookup fails (best-effort, like invites).
  async _studentOrgMembership(org, githubUser) {
    if (!this._githubClient || !org || !githubUser) return null;
    try {
      if (!(await this._orgPolicy(org)).ok) return null;
      return await this._githubClient.getOrgMembership(org, githubUser);
    } catch {
      return null;
    }
  }

  // Students outside the org only get repo access once they accept GitHub's
  // collaborator invitation, so surface any invitation still waiting on them.
  // A student who has since joined the org doesn't need it: swap the invite
  // for direct access. Only open assignments matter: locked repos are
  // read-only anyway.
  async _withPendingInvites(assignments, githubUser, membership = null) {
    if (!this._githubClient) return assignments;
    const isMember = membership?.state === 'active';
    return Promise.all(assignments.map(async a => {
      if (!a.accepted || !a.repo_url || (a.status !== 'PUBLISHED' && a.status !== 'PREVIEW')) return a;
      const match = a.repo_url.match(/github\.com\/([^/]+)\/([^/]+)/);
      if (!match) return a;
      const [, owner, repo] = match;
      const wanted = this._studentPermission(a, githubUser);
      if (wanted === 'none') return a;
      try {
        const invitations = await this._githubClient.listRepoInvitations(owner, repo);
        const mine = invitations.filter(inv => isSameGithubUser(inv.invitee?.login, githubUser));
        if (!mine.length) return a;
        if (isMember) {
          try {
            await Promise.all(mine.map(inv => this._githubClient.deleteRepoInvitation(owner, repo, inv.id)));
            await this._githubClient.addCollaborator(owner, repo, githubUser, wanted);
            return a;
          } catch {
            // fall through and show the invite
          }
        }
        return { ...a, invite: { url: `${a.repo_url}/invitations`, expired: !!mine[0].expired } };
      } catch {
        return a; // invite status is best-effort; never block the page on it
      }
    }));
  }

  _getAssignmentDetailHandler(req, res) {
    const id = parseInt(new URL(req.url, 'http://localhost').pathname.split('/').pop(), 10);
    if (!this._isAdmin(req)) {
      // Graders may view assignments in their courses; 403 (not 404) for
      // anything else so non-graders can't probe which ids exist.
      const a = Number.isFinite(id) ? this._getAssignment(id) : null;
      if (!a || !this._canGrade(req, a.course_id)) return this._forbidden(res);
    }
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    const course = this._getCourse(assignment.course_id);
    const people = this._getAssignmentPeople(id);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ assignment, course, people }));
  }

  async _getAssignmentRepoInfoHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const parsedUrl = new URL(req.url, 'http://localhost');
    const segments = parsedUrl.pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    if (!this._githubClient) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github not configured' }));
    }

    const force = parsedUrl.searchParams.get('force') === 'true';
    const cached = this._repoInfoCache.get(id);
    if (!force && cached) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ repoInfo: cached.data, cached: true, fetchedAt: cached.fetchedAt }));
    }

    const course = this._getCourse(assignment.course_id);
    const people = this._getAssignmentPeople(id);
    const students = people.filter(p => p.repo_url && p.github_user);

    if (!students.length) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ repoInfo: [] }));
    }

    // Fetch template HEAD tree SHA once (for questions-branch staleness check).
    // We compare tree SHAs (file content), not commit SHAs, because GitHub template
    // repos produce fresh commit SHAs even when content is identical to the template.
    let templateHeadTreeSha = null;
    if (assignment.template_repo && course?.github_org) {
      try {
        const templateRepoData = await this._githubClient.getRepo(course.github_org, assignment.template_repo);
        const templateRef = await this._githubClient.getRef(course.github_org, assignment.template_repo, `heads/${templateRepoData.default_branch}`);
        const templateCommit = await this._githubClient.getCommit(course.github_org, assignment.template_repo, templateRef.object.sha);
        templateHeadTreeSha = templateCommit.tree.sha;
      } catch {
        // staleness will be unknown if template info is unavailable
      }
    }

    const repoInfo = await Promise.all(students.map(async (person) => {
      const { github_user, repo_url } = person;
      const match = repo_url.match(/github\.com\/([^/]+)\/([^/]+)/);
      if (!match) return { github_user, error: 'invalid repo_url' };
      const [, owner, repo] = match;

      const [commitsResult, questionsRefResult, permissionResult, invitationsResult] = await Promise.allSettled([
        this._githubClient.listCommits(owner, repo, { author: github_user, perPage: 100 }),
        this._githubClient.getRef(owner, repo, 'heads/questions'),
        this._githubClient.getCollaboratorPermission(owner, repo, github_user),
        this._githubClient.listRepoInvitations(owner, repo),
      ]);
      const access = permissionResult.status === 'fulfilled' && invitationsResult.status === 'fulfilled'
        ? summarizeAccess(permissionResult.value, invitationsResult.value, github_user)
        : { access: null, invite: null };

      const commitCount = commitsResult.status === 'fulfilled' ? commitsResult.value.length : null;
      const latestCommitAt = commitsResult.status === 'fulfilled' && commitsResult.value.length > 0
        ? (commitsResult.value[0].commit.committer?.date ?? commitsResult.value[0].commit.author?.date ?? null)
        : null;

      let questionsStale = null;
      let questionsModified = null;
      if (questionsRefResult.status === 'fulfilled') {
        try {
          const questionsCommit = await this._githubClient.getCommit(owner, repo, questionsRefResult.value.object.sha);
          questionsModified = !isTemplateOwnedCommit(questionsCommit);
          if (templateHeadTreeSha) questionsStale = questionsCommit.tree.sha !== templateHeadTreeSha;
        } catch {
          questionsStale = null;
          questionsModified = null;
        }
      }

      const errors = [
        commitsResult.status === 'rejected' ? commitsResult.reason?.message : null,
        questionsRefResult.status === 'rejected' ? questionsRefResult.reason?.message : null,
      ].filter(Boolean);

      return {
        github_user,
        commit_count: commitCount,
        latest_commit_at: latestCommitAt,
        questions_stale: questionsStale,
        questions_modified: questionsModified,
        ...access,
        ...(errors.length ? { errors } : {}),
      };
    }));

    const fetchedAt = Date.now();
    this._repoInfoCache.set(id, { data: repoInfo, fetchedAt });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ repoInfo, fetchedAt }));
  }

  async _updateStaleReposHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    if (!this._githubClient) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github not configured' }));
    }
    const course = this._getCourse(assignment.course_id);
    if (!assignment.template_repo || !course?.github_org) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment has no template repo or course has no github org' }));
    }

    const cached = this._repoInfoCache.get(id);
    if (!cached) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Repo info not loaded; refresh first.' }));
    }

    const staleGithubUsers = new Set(cached.data.filter(r => r.questions_stale === true && r.questions_modified !== true).map(r => r.github_user));
    const people = this._getAssignmentPeople(id);
    const students = people.filter(p => p.repo_url && p.github_user && staleGithubUsers.has(p.github_user));

    if (!students.length) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ pushed: 0, autoMerged: 0, failed: [] }));
    }

    const { github_org: org, template_repo: templateRepo } = { github_org: course.github_org, template_repo: assignment.template_repo };
    const templateRepoData = await this._githubClient.getRepo(org, templateRepo);
    const templateRef = await this._githubClient.getRef(org, templateRepo, `heads/${templateRepoData.default_branch}`);
    const templateCommit = await this._githubClient.getCommit(org, templateRepo, templateRef.object.sha);
    const templateTree = await this._githubClient.getTree(org, templateRepo, templateCommit.tree.sha, { recursive: true });
    const templateBlobs = await Promise.all(
      templateTree.tree
        .filter(e => e.type === 'blob')
        .map(async entry => {
          const blob = await this._githubClient.getBlob(org, templateRepo, entry.sha);
          return { path: entry.path, mode: entry.mode, content: blob.content, encoding: blob.encoding };
        })
    );

    const results = await Promise.allSettled(students.map(async ({ github_user, repo_url }) => {
      const match = repo_url.match(/github\.com\/([^/]+)\/([^/]+)/);
      if (!match) throw new Error(`invalid repo_url: ${repo_url}`);
      const [, owner, repo] = match;

      const qRef = await this._githubClient.getRef(owner, repo, 'heads/questions');
      const qRefSha = qRef.object.sha;
      // Re-check right before pushing: the cached repo info may predate a student commit.
      const qCommit = await this._githubClient.getCommit(owner, repo, qRefSha);
      if (!isTemplateOwnedCommit(qCommit)) {
        throw new Error('questions branch has non-template commits; not overwriting');
      }

      const blobEntries = await Promise.all(
        templateBlobs.map(async ({ path, mode, content, encoding }) => {
          const blob = await this._githubClient.createBlob(owner, repo, { content, encoding });
          return { path, mode, type: 'blob', sha: blob.sha };
        })
      );
      const newTree = await this._githubClient.createTree(owner, repo, { tree: blobEntries });
      const newCommit = await this._githubClient.createCommit(owner, repo, {
        message: TEMPLATE_UPDATE_MESSAGE,
        tree: newTree.sha,
        parents: [qRefSha],
      });
      await this._githubClient.updateRef(owner, repo, 'heads/questions', newCommit.sha);

      let autoMerged = false;
      try {
        await this._githubClient.mergeRepo(owner, repo, { base: 'main', head: 'questions', commitMessage: 'Merge template update' });
        autoMerged = true;
      } catch (e) {
        if (e.status === 409) {
          const existingPRs = await this._githubClient.listPullRequests(owner, repo, { state: 'open' });
          const hasPR = existingPRs.some(pr => pr.head.ref === 'questions' && pr.base.ref === 'main');
          if (!hasPR) {
            await this._githubClient.createPullRequest(owner, repo, {
              title: 'Template update',
              head: 'questions',
              base: 'main',
              body: 'The assignment template has been updated. Merge this PR to pull the changes into your `main` branch.\n\nIf you get merge conflicts, resolve them and commit the result.',
            });
          }
        } else {
          throw e;
        }
      }
      return { github_user, autoMerged };
    }));

    this._repoInfoCache.delete(id);

    const failed = results
      .map((r, i) => r.status === 'rejected' ? { github_user: students[i].github_user, error: r.reason?.message ?? String(r.reason) } : null)
      .filter(Boolean);
    const autoMergedCount = results.filter(r => r.status === 'fulfilled' && r.value?.autoMerged === true).length;
    const pushed = results.length - failed.length;

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ pushed, autoMerged: autoMergedCount, failed }));
  }

  // Re-invite every student who lacks the access the assignment's status calls
  // for and has no live invitation: expired invites are deleted and replaced,
  // and students who declined (or were never invited) get a fresh one.
  async _resendInvitesHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    if (assignment.status === 'UNPUBLISHED') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment is UNPUBLISHED' }));
    }
    if (!this._githubClient) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github not configured' }));
    }

    const { resent, failed } = await this.resendInvitesForAssignment(assignment);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ resent, failed }));
  }

  // With expiredOnly, only students whose invitation expired are re-invited;
  // students who declined (or were never invited) are left alone so a
  // scheduled sweep doesn't keep re-inviting someone who said no.
  async resendInvitesForAssignment(assignment, { expiredOnly = false } = {}) {
    const { id } = assignment;
    const students = this._getAssignmentPeople(id).filter(p => p.repo_url && p.github_user);

    const results = await Promise.allSettled(students.map(async ({ github_user, repo_url }) => {
      const match = repo_url.match(/github\.com\/([^/]+)\/([^/]+)/);
      if (!match) throw new Error(`invalid repo_url: ${repo_url}`);
      const [, owner, repo] = match;
      const wanted = this._studentPermission(assignment, github_user);
      // A timed assignment's student gets access once their attempt ends.
      if (wanted === 'none') return null;
      const [permission, invitations] = await Promise.all([
        this._githubClient.getCollaboratorPermission(owner, repo, github_user),
        this._githubClient.listRepoInvitations(owner, repo),
      ]);
      if (hasAccess(permission, wanted)) return null;
      const mine = invitations.filter(inv => isSameGithubUser(inv.invitee?.login, github_user));
      // An org member gets access directly, so any invite (live or not) can go.
      // The sweep (expiredOnly) only does this for students who still hold an
      // invite, so it never grants access to someone it wouldn't re-invite.
      const membership = expiredOnly && mine.length === 0 ? null
        : await Promise.resolve().then(() => this._githubClient.getOrgMembership(owner, github_user)).catch(() => null);
      if (membership?.state === 'active') {
        await Promise.all(mine.map(inv => this._githubClient.deleteRepoInvitation(owner, repo, inv.id)));
        await this._githubClient.addCollaborator(owner, repo, github_user, wanted);
        return { github_user, direct: true };
      }
      if (mine.some(inv => !inv.expired)) return null;
      if (expiredOnly && mine.length === 0) return null;
      await Promise.all(mine.map(inv => this._githubClient.deleteRepoInvitation(owner, repo, inv.id)));
      await this._githubClient.addCollaborator(owner, repo, github_user, wanted);
      return { github_user };
    }));

    const resent = results
      .map(r => r.status === 'fulfilled' ? r.value : null)
      .filter(Boolean);
    const failed = results
      .map((r, i) => r.status === 'rejected' ? { github_user: students[i].github_user, error: r.reason?.message ?? String(r.reason) } : null)
      .filter(Boolean);

    this._repoInfoCache.delete(id);
    return { resent, failed };
  }

  // Scheduled sweep: replace expired invitations across every course's
  // PUBLISHED assignments. Assignments run one at a time to keep the
  // GitHub API load even. Returns per-assignment results that did anything.
  async resendExpiredInvites() {
    if (!this._githubClient) return [];
    const summary = [];
    for (const course of this._listCourses()) {
      if (course.archived_at) continue;
      for (const assignment of this._listAssignments(course.id)) {
        if (assignment.status !== 'PUBLISHED') continue;
        try {
          const { resent, failed } = await this.resendInvitesForAssignment(assignment, { expiredOnly: true });
          if (resent.length || failed.length) summary.push({ assignment_id: assignment.id, resent, failed });
        } catch (err) {
          summary.push({ assignment_id: assignment.id, resent: [], failed: [{ github_user: '', error: err.message }] });
        }
      }
    }
    return summary;
  }

  async _lockAssignmentHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    if (assignment.status !== 'PUBLISHED') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: `assignment must be PUBLISHED to lock (is ${assignment.status})` }));
    }
    if (!this._githubClient) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github not configured' }));
    }

    const solutionGithubUser = this._getAssignmentWithCourse(id)?.solution_github_user;
    const people = this._getAssignmentPeople(id);
    const students = people.filter(p => p.repo_url && p.github_user && p.github_user !== solutionGithubUser);

    const results = await Promise.allSettled(students.map(async ({ github_user, repo_url }) => {
      const match = repo_url.match(/github\.com\/([^/]+)\/([^/]+)/);
      if (!match) throw new Error(`invalid repo_url: ${repo_url}`);
      const [, owner, repo] = match;
      await this._githubClient.addCollaborator(owner, repo, github_user, 'pull');
      return { github_user };
    }));

    const succeeded = results
      .map((r, i) => r.status === 'fulfilled' ? { github_user: students[i].github_user } : null)
      .filter(Boolean);
    const failed = results
      .map((r, i) => r.status === 'rejected' ? { github_user: students[i].github_user, error: r.reason?.message ?? String(r.reason) } : null)
      .filter(Boolean);

    let locked = false;
    if (failed.length === 0) {
      this._updateAssignment({ id, status: 'LOCKED' });
      locked = true;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ locked, succeeded, failed }));
  }

  async _unlockAssignmentHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    if (assignment.status !== 'LOCKED') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: `assignment must be LOCKED to unlock (is ${assignment.status})` }));
    }
    if (!this._githubClient) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github not configured' }));
    }

    const solutionGithubUser = this._getAssignmentWithCourse(id)?.solution_github_user;
    const people = this._getAssignmentPeople(id);
    const students = people.filter(p => p.repo_url && p.github_user && p.github_user !== solutionGithubUser);

    const results = await Promise.allSettled(students.map(async ({ github_user, repo_url }) => {
      const match = repo_url.match(/github\.com\/([^/]+)\/([^/]+)/);
      if (!match) throw new Error(`invalid repo_url: ${repo_url}`);
      const [, owner, repo] = match;
      // Workspace-only and timed assignments don't get write access back.
      const wanted = this._studentPermission({ ...assignment, status: 'PUBLISHED' }, github_user);
      if (wanted === 'none') await this._githubClient.removeCollaborator(owner, repo, github_user);
      else await this._githubClient.addCollaborator(owner, repo, github_user, wanted);
      return { github_user };
    }));

    const succeeded = results
      .map((r, i) => r.status === 'fulfilled' ? { github_user: students[i].github_user } : null)
      .filter(Boolean);
    const failed = results
      .map((r, i) => r.status === 'rejected' ? { github_user: students[i].github_user, error: r.reason?.message ?? String(r.reason) } : null)
      .filter(Boolean);

    let unlocked = false;
    if (failed.length === 0) {
      this._updateAssignment({ id, status: 'PUBLISHED' });
      unlocked = true;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ unlocked, succeeded, failed }));
  }

  async _openSolutionHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    if (assignment.status !== 'LOCKED') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: `assignment must be LOCKED to open solution (is ${assignment.status})` }));
    }
    if (!this._githubClient) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github not configured' }));
    }
    const assignmentWithCourse = this._getAssignmentWithCourse(id);
    const solutionGithubUser = assignmentWithCourse?.solution_github_user;
    const repoPrefix = assignment.repo_prefix;
    if (!solutionGithubUser || !repoPrefix) {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course solution_github_user and assignment repo_prefix must be set to open solution' }));
    }
    const solutionOwner = assignmentWithCourse.github_org;
    const solutionRepo = `${repoPrefix}-${solutionGithubUser}`;

    const people = this._getAssignmentPeople(id);
    const students = people.filter(p => p.github_user && p.github_user !== solutionGithubUser);

    const results = await Promise.allSettled(students.map(async ({ github_user }) => {
      await this._githubClient.addCollaborator(solutionOwner, solutionRepo, github_user, 'read');
      return { github_user };
    }));

    const succeeded = results
      .map((r, i) => r.status === 'fulfilled' ? { github_user: students[i].github_user } : null)
      .filter(Boolean);
    const failed = results
      .map((r, i) => r.status === 'rejected' ? { github_user: students[i].github_user, error: r.reason?.message ?? String(r.reason) } : null)
      .filter(Boolean);

    let opened = false;
    if (failed.length === 0) {
      this._updateAssignment({ id, status: 'SOLUTION' });
      opened = true;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ opened, succeeded, failed }));
  }

  async _closeSolutionHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    if (assignment.status !== 'SOLUTION') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: `assignment must be SOLUTION to close solution (is ${assignment.status})` }));
    }
    if (!this._githubClient) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github not configured' }));
    }
    const assignmentWithCourse = this._getAssignmentWithCourse(id);
    const solutionGithubUser = assignmentWithCourse?.solution_github_user;
    const repoPrefix = assignment.repo_prefix;
    if (!solutionGithubUser || !repoPrefix) {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course solution_github_user and assignment repo_prefix must be set to close solution' }));
    }
    const solutionOwner = assignmentWithCourse.github_org;
    const solutionRepo = `${repoPrefix}-${solutionGithubUser}`;

    const people = this._getAssignmentPeople(id);
    const students = people.filter(p => p.github_user && p.github_user !== solutionGithubUser);
    const studentLogins = new Set(students.map(s => s.github_user));

    const results = await Promise.allSettled(students.map(async ({ github_user }) => {
      await this._githubClient.removeCollaborator(solutionOwner, solutionRepo, github_user);
      return { github_user };
    }));

    const succeeded = results
      .map((r, i) => r.status === 'fulfilled' ? { github_user: students[i].github_user } : null)
      .filter(Boolean);
    const failed = results
      .map((r, i) => r.status === 'rejected' ? { github_user: students[i].github_user, error: r.reason?.message ?? String(r.reason) } : null)
      .filter(Boolean);

    if (failed.length === 0) {
      try {
        const invitations = await this._githubClient.listRepoInvitations(solutionOwner, solutionRepo);
        const pending = invitations.filter(inv => studentLogins.has(inv.invitee?.login));
        await Promise.all(pending.map(inv => this._githubClient.deleteRepoInvitation(solutionOwner, solutionRepo, inv.id)));
      } catch (err) {
        failed.push({ github_user: '', error: `Invite cleanup: ${err.message}` });
      }
    }

    let closed = false;
    if (failed.length === 0) {
      this._updateAssignment({ id, status: 'LOCKED' });
      closed = true;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ closed, succeeded, failed }));
  }

  async _patchAssignmentHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const id = parseInt(new URL(req.url, 'http://localhost').pathname.split('/').pop(), 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid_body' }));
    }
    const { status } = body;
    if (!status || typeof status !== 'string') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'status is required' }));
    }
    const existing = this._getAssignment(id);
    if (!existing) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    const allowed = ALLOWED_TRANSITIONS[existing.status];
    if (!allowed || !allowed.has(status)) {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: `cannot transition from ${existing.status} to ${status}` }));
    }
    const assignment = this._updateAssignment({ id, status });
    const pointsSetupUrl = await this._pointsSetupUrl(req.user, assignment, status);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ assignment, ...(pointsSetupUrl && { pointsSetupUrl }) }));
  }

  // Workspace-only and timing. Turning either on or off for an open
  // assignment changes the access students should have, so their repos are
  // brought in line (sync: { updated, failed }).
  async _assignmentSettingsHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    if (!this._updateAssignmentSettings) {
      res.writeHead(501, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'settings not configured' }));
    }
    const existing = this._getAssignment(id);
    if (!existing) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid_body' }));
    }
    const { settings, error } = parseAssignmentSettings(body, existing);
    if (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error }));
    }
    const assignment = this._updateAssignmentSettings(id, settings);
    const accessChanged = !!existing.workspace_only !== !!assignment.workspace_only
      || !!existing.time_limit_minutes !== !!assignment.time_limit_minutes;
    const open = assignment.status === 'PUBLISHED' || assignment.status === 'PREVIEW';
    const sync = accessChanged && open && this._githubClient ? await this.syncStudentPermissions(assignment) : null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ assignment, sync }));
  }

  // A timed assignment's attempts and per-student time limits (admin only).
  _listAttemptsHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const id = parseInt(new URL(req.url, 'http://localhost').pathname.split('/')[3], 10);
    const assignment = Number.isFinite(id) ? this._getAssignment(id) : null;
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ attempts: this._listAttempts(id), overrides: this._listTimeOverrides(id) }));
  }

  // PUT { time_limit_minutes } or DELETE .../overrides/:githubUser. A running
  // attempt's end moves to match; a finished one stays as it was.
  async _timeOverrideHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[3], 10);
    const githubUser = decodeURIComponent(segments[5] ?? '');
    const assignment = Number.isFinite(id) ? this._getAssignment(id) : null;
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (!assignment) return send(404, { error: 'assignment not found' });
    if (!GITHUB_LOGIN.test(githubUser)) return send(400, { error: 'invalid GitHub username' });
    if (!this._setTimeOverride || !this._deleteTimeOverride) return send(501, { error: 'time overrides not configured' });
    const key = { assignment_id: id, github_user: githubUser };
    let override = null;
    if (req.method === 'DELETE') {
      this._deleteTimeOverride(key);
    } else {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        return send(400, { error: 'invalid_body' });
      }
      const minutes = body?.time_limit_minutes;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TIME_LIMIT_MINUTES) {
        return send(400, { error: `time_limit_minutes must be a whole number from 1 to ${MAX_TIME_LIMIT_MINUTES}` });
      }
      override = this._setTimeOverride({ ...key, time_limit_minutes: minutes });
    }
    let attempt = this._getAttempt(key);
    if (attempt && !attempt.submitted_at && isTimed(assignment) && this._setAttemptEndsAt) {
      const endsAt = computeEndsAt(assignment, override, Date.parse(attempt.started_at));
      attempt = this._setAttemptEndsAt({ ...key, ends_at: new Date(endsAt).toISOString() });
    }
    send(200, { override, attempt });
  }

  // Once a student's timed attempt ends they may read their repo (to see what
  // was submitted, and later the feedback).
  async grantAccessAfterAttempt(assignmentId, githubUser) {
    if (!this._githubClient) return;
    const assignment = this._getAssignment(assignmentId);
    const repoUrl = this._getAcceptance({ assignment_id: assignmentId, github_user: githubUser })?.repo_url;
    const match = repoUrl?.match(/github\.com\/([^/]+)\/([^/]+)/);
    if (!assignment || !match) return;
    const wanted = this._studentPermission(assignment, githubUser);
    if (wanted !== 'none') await this._githubClient.addCollaborator(match[1], match[2], githubUser, wanted);
  }

  // The access a student should have on their repo for this assignment (an
  // assignments row), as 'push' | 'pull' | 'none'.
  _studentPermission(assignment, githubUser) {
    const solution_github_user = this._getAssignmentWithCourse(assignment.id)?.solution_github_user ?? null;
    return studentRepoPermission({ ...assignment, solution_github_user }, githubUser, {
      attemptEnded: !!assignment.time_limit_minutes && this._isAttemptEnded(assignment.id, githubUser),
    });
  }

  // Sets every accepted student's repo access to what the assignment calls
  // for, up or down. A pending invitation is replaced by one at the right
  // level; a student with no access and no invitation (declined, or never
  // invited) is left for resend-invites.
  async syncStudentPermissions(assignment) {
    const students = this._getAssignmentPeople(assignment.id).filter(p => p.repo_url && p.github_user);
    const results = await Promise.allSettled(students.map(async ({ github_user, repo_url }) => {
      const match = repo_url.match(/github\.com\/([^/]+)\/([^/]+)/);
      if (!match) throw new Error(`invalid repo_url: ${repo_url}`);
      const [, owner, repo] = match;
      const wanted = this._studentPermission(assignment, github_user);
      const [current, invitations] = await Promise.all([
        this._githubClient.getCollaboratorPermission(owner, repo, github_user),
        this._githubClient.listRepoInvitations(owner, repo),
      ]);
      const mine = invitations.filter(inv => isSameGithubUser(inv.invitee?.login, github_user));
      if (current === 'admin') return null; // an org owner; nothing hw grants changes that
      if (current === GITHUB_PERMISSION[wanted] && (wanted !== 'none' || mine.length === 0)) return null;
      if (wanted !== 'none' && current === 'none' && mine.length === 0) return null;
      await Promise.all(mine.map(inv => this._githubClient.deleteRepoInvitation(owner, repo, inv.id)));
      if (wanted === 'none') {
        if (current !== 'none') await this._githubClient.removeCollaborator(owner, repo, github_user);
      } else {
        await this._githubClient.addCollaborator(owner, repo, github_user, wanted);
      }
      return { github_user, permission: wanted };
    }));
    return {
      updated: results.map(r => r.status === 'fulfilled' ? r.value : null).filter(Boolean),
      failed: results
        .map((r, i) => r.status === 'rejected' ? { github_user: students[i].github_user, error: r.reason?.message ?? String(r.reason) } : null)
        .filter(Boolean),
    };
  }

  // The workspace lets students edit only files that carry points in grade, so
  // a PREVIEW/PUBLISHED assignment with no points is read-only for everyone.
  // Returns grade's assignment page (where points are assigned) in that case.
  // Best-effort: if grade can't be reached, say nothing rather than fail the
  // transition.
  async _pointsSetupUrl(user, assignment, status) {
    if (status !== 'PREVIEW' && status !== 'PUBLISHED') return null;
    if (!this._editableFiles || !this._gradeUrl) return null;
    try {
      const files = await this._editableFiles(user, assignment.course_id, assignment.id);
      if (files.length > 0) return null;
    } catch {
      return null;
    }
    return `${this._gradeUrl}/assignment/?courseId=${assignment.course_id}&id=${assignment.id}`;
  }

  _deleteAssignmentHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const id = parseInt(new URL(req.url, 'http://localhost').pathname.split('/').pop(), 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    if (!DELETABLE_STATUSES.has(assignment.status)) {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: `only UNPUBLISHED or PREVIEW assignments can be deleted (is ${assignment.status})` }));
    }
    try {
      this._deleteAssignment(id);
      res.writeHead(204);
      res.end();
    } catch (err) {
      if (err.code === 'NOT_FOUND') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'assignment not found' }));
      }
      throw err;
    }
  }

  async _createAssignmentHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const course = this._getCourse(id);
    if (!course) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course not found' }));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid_body' }));
    }
    const assignment = this._createAssignment({ course_id: id, template_repo: body.template_repo?.trim() || null, repo_prefix: body.repo_prefix?.trim() || null });
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ assignment }));
  }

  async _listRepos(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const course = this._getCourse(id);
    if (!course) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course not found' }));
    }
    if (!this._githubClient) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github not configured' }));
    }
    try {
      const repos = await this._githubClient.listOrgRepos(course.github_org, { templatesOnly: true });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ repos }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  }

  async _acceptAssignmentHandler(req, res) {
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const assignment = this._getAssignment(id);
    if (!assignment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not found' }));
    }
    const githubUser = req.user.github_username;
    const withCourse = this._getAssignmentWithCourse(id);
    const solutionGithubUser = withCourse?.solution_github_user;
    // Accepting creates a repo and invites the user to the course's org, so
    // only people the course knows about may do it.
    const courseAccess = { id: assignment.course_id, solution_github_user: solutionGithubUser, archived_at: withCourse?.archived_at };
    if (!this._isInCourse(req, courseAccess)) return this._forbidden(res);
    const isPreviewForSolutionUser = assignment.status === 'PREVIEW'
      && isSameGithubUser(solutionGithubUser, githubUser);
    if (assignment.status !== 'PUBLISHED' && !isPreviewForSolutionUser) {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'assignment not published' }));
    }

    // If no GitHub client or no repo_prefix/template_repo, accept immediately and skip provisioning
    if (!this._githubClient || !assignment.template_repo || !assignment.repo_prefix) {
      this._acceptAssignment({ assignment_id: id, github_user: githubUser });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ assignment }));
    }

    // Return cached URLs if already fully provisioned
    const existing = this._getAcceptance({ assignment_id: id, github_user: githubUser });
    if (existing?.repo_url) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ assignment, repoUrl: existing.repo_url, prUrl: existing.pr_url }));
    }

    const assignmentWithCourse = this._getAssignmentWithCourse(id);
    const collaborators = (assignmentWithCourse
      ? (this._getCourse(assignmentWithCourse.course_id)?.collaborators ?? [])
      : []);
    const templateOwner = assignmentWithCourse.github_org;
    const templateRepo = assignment.template_repo;

    // An org member is given repo access directly, with no invite to accept.
    await this._ensureOrgMember(assignmentWithCourse.github_org, githubUser);

    const completedSteps = [];
    let repoUrl, prUrl;
    try {
      ({ repoUrl, prUrl } = await setupRepo(this._githubClient, {
        org: assignmentWithCourse.github_org,
        templateOwner,
        templateRepo,
        repoPrefix: assignment.repo_prefix,
        collaborators,
        githubUser,
        studentPermission: this._studentPermission(assignment, githubUser),
        onStep: (step) => completedSteps.push(step),
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: err.message, failedStep: err.step ?? null, completedSteps }));
    }

    // Only mark as accepted once all provisioning steps have succeeded
    this._acceptAssignment({ assignment_id: id, github_user: githubUser });
    this._setAcceptanceUrls({ assignment_id: id, github_user: githubUser, repo_url: repoUrl, pr_url: prUrl });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ assignment, repoUrl, prUrl, steps: completedSteps }));
  }

  async _update(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);

    const id = parseInt(new URL(req.url, 'http://localhost').pathname.split('/').pop(), 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);

    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid_body' }));
    }

    const solution_github_user = body.solution_github_user?.trim() || null;
    const canvasCourseId = 'canvas_course_id' in body ? parseCanvasCourseId(body.canvas_course_id) : null;
    if (canvasCourseId === undefined) return this._badCanvasCourse(res);

    try {
      const course = this._updateCourse({ id, solution_github_user });
      if ('canvas_course_id' in body) {
        this._setCanvasCourseId?.({ course_id: course.id, canvas_course_id: canvasCourseId });
      }
      if ('collaborators' in body) {
        this._setCourseCollaborators({ course_id: course.id, github_users: parseCollaborators(body.collaborators) });
      }
      if ('name' in body && typeof body.name === 'string' && body.name.trim()) {
        this._setCourseName({ course_id: course.id, name: body.name.trim() });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ course: this._getCourse(course.id) }));
    } catch (err) {
      if (err.code === 'NOT_FOUND') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'course not found' }));
      }
      throw err;
    }
  }

  // Archiving only hides the course from students and TAs; nothing on GitHub
  // changes, and unarchiving restores their access.
  _setArchivedHandler(req, res, archived) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    try {
      this._setCourseArchived({ id, archived });
    } catch (err) {
      if (err.code === 'NOT_FOUND') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'course not found' }));
      }
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: err.message }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ course: this._getCourse(id) }));
  }

  _deleteCourseHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const id = parseInt(new URL(req.url, 'http://localhost').pathname.split('/').pop(), 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    try {
      this._deleteCourse(id);
      res.writeHead(204);
      res.end();
    } catch (err) {
      if (err.code === 'NOT_FOUND') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'course not found' }));
      }
      throw err;
    }
  }

  async _addPersonHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 2], 10);
    if (!Number.isFinite(id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    const course = this._getCourse(id);
    if (!course) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'course not found' }));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid_body' }));
    }
    const { role, github_user } = body;
    if (!github_user || typeof github_user !== 'string' || !github_user.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'github_user is required' }));
    }
    const person = this._addCoursePerson({ course_id: id, github_user: github_user.trim(), role: role?.trim() || null });
    const orgMembership = isStudentRole(role?.trim())
      ? await this._ensureOrgMember(course.github_org, github_user.trim())
      : 'skipped';
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ person, orgMembership }));
  }

  // Adds many people at once. Body: { people: [{ github_user, role }] }.
  // Someone already on the roster (matched case-insensitively, keeping their
  // stored login) just gets the new role. Students are invited to the org as
  // with a single add. Returns one result per entry, in order:
  // { github_user, role, status, orgMembership?, error? }, where status is
  // added | updated | unchanged | invalid | duplicate (repeated in this batch).
  async _bulkAddPeopleHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const id = parseInt(segments[segments.length - 3], 10);
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (!Number.isFinite(id)) return send(400, { error: 'invalid id' });
    const course = this._getCourse(id);
    if (!course) return send(404, { error: 'course not found' });
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      return send(400, { error: 'invalid_body' });
    }
    const entries = body?.people;
    if (!Array.isArray(entries) || entries.length === 0) return send(400, { error: 'people must be a non-empty list' });
    if (entries.length > MAX_BULK_PEOPLE) return send(400, { error: `at most ${MAX_BULK_PEOPLE} people at a time` });

    const roster = new Map(this._getCoursePeople(id).map(p => [p.github_user.toLowerCase(), p]));
    const seen = new Set();
    const results = entries.map(entry => {
      const login = typeof entry?.github_user === 'string' ? entry.github_user.trim().replace(/^@/, '') : '';
      const role = typeof entry?.role === 'string' && entry.role.trim() ? entry.role.trim() : null;
      if (!GITHUB_LOGIN.test(login)) return { github_user: login, role, status: 'invalid', error: 'not a valid GitHub username' };
      if (role && role.length > MAX_ROLE_LENGTH) return { github_user: login, role, status: 'invalid', error: 'role is too long' };
      const key = login.toLowerCase();
      if (seen.has(key)) return { github_user: login, role, status: 'duplicate' };
      seen.add(key);
      const existing = roster.get(key);
      const github_user = existing?.github_user ?? login;
      this._addCoursePerson({ course_id: id, github_user, role });
      const status = !existing ? 'added' : (existing.role ?? null) === role ? 'unchanged' : 'updated';
      return { github_user, role, status, orgMembership: 'skipped' };
    });

    const toInvite = results.filter(r => r.orgMembership && isStudentRole(r.role));
    let next = 0;
    const worker = async () => {
      while (next < toInvite.length) {
        const r = toInvite[next++];
        r.orgMembership = await this._ensureOrgMember(course.github_org, r.github_user);
      }
    };
    await Promise.all(Array.from({ length: BULK_ORG_CONCURRENCY }, worker));
    send(200, { results });
  }

  _removePersonHandler(req, res) {
    if (!this._isAdmin(req)) return this._forbidden(res);
    const segments = new URL(req.url, 'http://localhost').pathname.split('/');
    const person_id = parseInt(segments[segments.length - 1], 10);
    const id = parseInt(segments[segments.length - 3], 10);
    if (!Number.isFinite(id) || !Number.isFinite(person_id)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid id' }));
    }
    try {
      this._removeCoursePerson({ course_id: id, person_id });
      res.writeHead(204);
      res.end();
    } catch (err) {
      if (err.code === 'NOT_FOUND') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'person not found' }));
      }
      throw err;
    }
  }
}
