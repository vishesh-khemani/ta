import { Model } from './model.js';
import { View } from './view.js';

class Controller {
  constructor() {
    this._model = new Model();
    this._view = new View();
  }

  async init() {
    let user;
    try {
      user = await this._model.getMe();
      this._view.showUser(user);
    } catch {
      // badge stays empty
    }

    if (!user?.canGrade) {
      this._view.renderError('Access denied.');
      return;
    }

    this._view.onCourseChange(courseId => {
      if (courseId) window.location.href = `/course/?id=${courseId}`;
    });

    this._view.renderLoading();
    try {
      const { courses } = await this._model.listCourses();
      this._view.renderCourseSelect(courses);
    } catch (err) {
      this._view.renderError(err.message);
    }
  }
}

new Controller().init();
