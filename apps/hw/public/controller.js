import { Model } from './model.js';
import { View } from './view.js';

class Controller {
  constructor() {
    this._model = new Model();
    this._view = new View();
    this._courses = [];
    this._selectedCourseId = null;
    this._claimData = null;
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
    this._view.onSubmit(canvasUserId => this._onClaim(canvasUserId));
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
    try {
      const data = await this._model.getClaim(courseId);
      if (data.claimed) {
        this._claimData = data;
        const { assignments } = await this._model.listAssignments(courseId);
        this._view.renderStudentHome({ ...data, assignments });
      } else {
        this._view.renderClaimForm(this._courses, courseId, data.students);
      }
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
      const { assignments } = await this._model.listAssignments(this._selectedCourseId);
      this._view.renderStudentHome({ ...this._claimData, assignments });
    } catch (err) {
      this._view.showAcceptResult(assignmentId, {
        completedSteps: err.completedSteps ?? [],
        failedStep: err.failedStep ?? null,
        error: err.message,
      });
    }
  }

  async _onClaim(canvasUserId) {
    this._view.clearError();
    this._view.setSubmitLoading(true);
    try {
      const data = await this._model.postClaim(this._selectedCourseId, canvasUserId);
      this._claimData = data;
      const { assignments } = await this._model.listAssignments(this._selectedCourseId);
      this._view.renderStudentHome({ ...data, assignments });
    } catch (err) {
      if (err.status === 409 && err.message === 'already_claimed') {
        const data = await this._model.getClaim(this._selectedCourseId).catch(() => null);
        if (data?.claimed) {
          this._claimData = data;
          const { assignments } = await this._model.listAssignments(this._selectedCourseId).catch(() => ({ assignments: [] }));
          this._view.renderStudentHome({ ...data, assignments });
          return;
        }
      }
      const msg = err.message === 'slot_taken'
        ? 'That name was just claimed by someone else. Please choose another.'
        : err.message;
      this._view.showError(msg);
      this._view.setSubmitLoading(false);
    }
  }
}

new Controller().init();
