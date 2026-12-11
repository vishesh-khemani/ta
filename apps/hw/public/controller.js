import { Model } from './model.js';
import { View } from './view.js';

class Controller {
  constructor() {
    this._model = new Model();
    this._view = new View();
    this._courses = [];
    this._selectedCourseId = null;
  }

  async init() {
    let user;
    try {
      user = await this._model.getMe();
      this._view.showUser(user);
    } catch {
      // badge stays empty
    }

    if (user?.isAdmin) {
      window.location.replace('/admin/courses/');
      return;
    }

    this._view.onCourseChange(courseId => this._onCourseChange(courseId));
    this._view.onAccept(assignmentId => this._onAccept(assignmentId));

    this._view.renderLoading();
    try {
      const { courses } = await this._model.listCourses();
      this._courses = courses;
      this._view.renderCourseForm(courses);
    } catch (err) {
      this._view.renderError(err.message);
    }
  }

  async _onCourseChange(courseId) {
    this._selectedCourseId = courseId;
    if (!courseId) {
      this._view.renderCourseForm(this._courses);
      return;
    }
    const course = this._courses.find(c => String(c.id) === String(courseId));
    try {
      const { assignments, orgInvite } = await this._model.listAssignments(courseId);
      this._view.renderStudentHome({ course, assignments, orgInvite });
    } catch (err) {
      this._view.renderError(err.message);
    }
  }

  async _onAccept(assignmentId) {
    this._view.showAcceptLoading(assignmentId);
    try {
      const data = await this._model.acceptAssignment(assignmentId);
      if (data.steps) {
        this._view.showAcceptResult(assignmentId, { completedSteps: data.steps, failedStep: null });
        await new Promise(r => setTimeout(r, 1000));
      }
      const course = this._courses.find(c => String(c.id) === String(this._selectedCourseId));
      const { assignments, orgInvite } = await this._model.listAssignments(this._selectedCourseId);
      this._view.renderStudentHome({ course, assignments, orgInvite });
    } catch (err) {
      this._view.showAcceptResult(assignmentId, {
        completedSteps: err.completedSteps ?? [],
        failedStep: err.failedStep ?? null,
        error: err.message,
      });
    }
  }
}

new Controller().init();
