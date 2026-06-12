import { ClaimModel } from './model.js';
import { ClaimView } from './view.js';

class ClaimController {
  constructor() {
    this._model = new ClaimModel();
    this._view = new ClaimView();
    this._courses = [];
    this._selectedCourseId = null;
  }

  async init() {
    try {
      const user = await this._model.getMe();
      this._view.showUser(user);
    } catch {
      // badge stays empty
    }

    this._view.onCourseChange(courseId => this._onCourseChange(courseId));
    this._view.onSubmit(canvasUserId => this._onClaim(canvasUserId));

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
        this._view.renderClaimed(data);
      } else {
        this._view.renderClaimForm(this._courses, courseId, data.students);
      }
    } catch (err) {
      this._view.renderError(err.message);
    }
  }

  async _onClaim(canvasUserId) {
    this._view.clearError();
    this._view.setSubmitLoading(true);
    try {
      const data = await this._model.postClaim(this._selectedCourseId, canvasUserId);
      this._view.renderClaimed(data);
    } catch (err) {
      if (err.status === 409 && err.message === 'already_claimed') {
        const data = await this._model.getClaim(this._selectedCourseId).catch(() => null);
        if (data?.claimed) { this._view.renderClaimed(data); return; }
      }
      const msg = err.message === 'slot_taken'
        ? 'That name was just claimed by someone else. Please choose another.'
        : err.message;
      this._view.showError(msg);
      this._view.setSubmitLoading(false);
    }
  }
}

new ClaimController().init();
