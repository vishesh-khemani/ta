import { CourseModel } from './model.js';
import { CourseView } from './view.js';

class CourseController {
  constructor() {
    this._model = new CourseModel();
    this._view = new CourseView();
  }

  async init() {
    const courseId = new URLSearchParams(window.location.search).get('id');
    if (!courseId) {
      window.location.replace('/');
      return;
    }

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

    this._view.renderLoading();
    try {
      const [{ course }, { assignments }] = await Promise.all([
        this._model.getCourse(courseId),
        this._model.listAssignments(courseId),
      ]);
      this._view.setTitle(course);
      this._view.renderAssignments(assignments);
      this._view.onAssignmentClick(a => {
        window.location.href = `/assignment/?courseId=${courseId}&id=${a.id}`;
      });
    } catch (err) {
      this._view.renderError(err.message);
    }
  }
}

new CourseController().init();
