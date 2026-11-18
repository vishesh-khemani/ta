import { AssignmentsModel } from './model.js';
import { AssignmentsView } from './view.js';

class AssignmentsController {
  constructor() {
    this._model = new AssignmentsModel();
    this._view = new AssignmentsView();
    this._courseId = null;
  }

  async init() {
    const id = new URLSearchParams(window.location.search).get('id');
    if (!id) {
      window.location.href = '/admin/courses/';
      return;
    }
    this._courseId = id;

    const user = await this._model.getMe();
    if (!user.isAdmin) {
      window.location.href = '/';
      return;
    }
    this._view.showUser(user);
    this._view.onSubmit(({ template_repo, repo_prefix }) => this._onCreate({ template_repo, repo_prefix }));
    this._view.onDelete((id, name) => this._onDelete(id, name));
    this._view.onTransition((id, status, fromStatus) => this._onTransition(id, status, fromStatus));
    this._view.onFormOpen(() => this._loadRepos());

    try {
      const [{ course }, { assignments }] = await Promise.all([
        this._model.getCourse(id),
        this._model.getAssignments(id),
      ]);
      this._view.renderCourse(course);
      this._view.renderAssignments(assignments);
    } catch (err) {
      this._view.showPageError(err.message);
    }
  }

  async _loadRepos() {
    try {
      const [{ repos }, { assignments }] = await Promise.all([
        this._model.getRepos(this._courseId),
        this._model.getAssignments(this._courseId),
      ]);
      const used = new Set(assignments.map(a => a.template_repo).filter(Boolean));
      this._view.renderRepoOptions(repos.filter(r => !used.has(r.name)));
    } catch (err) {
      this._view.showFormError(err.message);
    }
  }

  async _onTransition(id, status, fromStatus) {
    if (status === 'LOCKED' && fromStatus === 'SOLUTION') {
      window.location.href = `/admin/courses/course/assignments/assignment/?id=${id}&action=close-solution`;
      return;
    }
    if (status === 'LOCKED') {
      window.location.href = `/admin/courses/course/assignments/assignment/?id=${id}&action=lock`;
      return;
    }
    if (status === 'PUBLISHED' && fromStatus === 'LOCKED') {
      window.location.href = `/admin/courses/course/assignments/assignment/?id=${id}&action=unlock`;
      return;
    }
    if (status === 'SOLUTION') {
      window.location.href = `/admin/courses/course/assignments/assignment/?id=${id}&action=open-solution`;
      return;
    }
    this._view.hidePointsNotice();
    this._view.clearActionError();
    try {
      const { assignment, pointsSetupUrl } = await this._model.transitionAssignment(id, status);
      const { assignments } = await this._model.getAssignments(this._courseId);
      this._view.renderAssignments(assignments);
      if (pointsSetupUrl) {
        this._view.showPointsNotice({ name: assignment.template_repo ?? 'This assignment', url: pointsSetupUrl, status });
      }
    } catch (err) {
      this._view.showActionError(err.message);
    }
  }

  async _onDelete(id, name) {
    if (!confirm(`Delete ${name}? Any acceptances (e.g. the solution user's) are removed too; GitHub repos are left in place.`)) return;
    this._view.clearActionError();
    try {
      await this._model.deleteAssignment(id);
      const { assignments } = await this._model.getAssignments(this._courseId);
      this._view.renderAssignments(assignments);
    } catch (err) {
      this._view.showActionError(err.message);
    }
  }

  async _onCreate({ template_repo, repo_prefix }) {
    this._view.clearFormError();
    this._view.setLoading(true);
    try {
      await this._model.createAssignment(this._courseId, { template_repo, repo_prefix });
      this._view.hideForm();
      const { assignments } = await this._model.getAssignments(this._courseId);
      this._view.renderAssignments(assignments);
    } catch (err) {
      this._view.showFormError(err.message);
    } finally {
      this._view.setLoading(false);
    }
  }
}

new AssignmentsController().init();
