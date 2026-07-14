import { CourseModel } from './model.js';
import { CourseView } from './view.js';

class CourseController {
  constructor() {
    this._model = new CourseModel();
    this._view = new CourseView();
  }

  async init() {
    const user = await this._model.getMe();
    if (!user.isAdmin) {
      window.location.href = '/';
      return;
    }
    this._view.showUser(user);
    this._view.onSubmit(({ github_org, canvas_course_id, solution_github_user, collaborators }) =>
      this._onCreate({ github_org, canvas_course_id, solution_github_user, collaborators })
    );
    this._view.onEditSave(({ id, canvas_course_id, solution_github_user, collaborators }) =>
      this._onEdit({ id, canvas_course_id, solution_github_user, collaborators })
    );
    this._view.onDelete((id) => this._onDelete(id));
    await this._loadCourses();
  }

  async _loadCourses() {
    const { courses } = await this._model.listCourses();
    this._view.renderCourses(courses);
  }

  async _onCreate({ github_org, canvas_course_id, solution_github_user, collaborators }) {
    this._view.clearError();
    this._view.setLoading(true);
    try {
      await this._model.createCourse({ github_org, canvas_course_id, solution_github_user, collaborators });
      this._view.hideForm();
      await this._loadCourses();
    } catch (err) {
      this._view.showError(err.message);
    } finally {
      this._view.setLoading(false);
    }
  }

  async _onEdit({ id, canvas_course_id, solution_github_user, collaborators }) {
    this._view.clearError();
    try {
      await this._model.updateCourse({ id, canvas_course_id, solution_github_user, collaborators });
      await this._loadCourses();
    } catch (err) {
      this._view.showError(err.message);
    }
  }

  async _onDelete(id) {
    this._view.clearError();
    try {
      await this._model.deleteCourse(id);
      await this._loadCourses();
    } catch (err) {
      this._view.showError(err.message);
    }
  }
}

new CourseController().init();
