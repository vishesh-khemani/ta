import { MyGradesModel } from './model.js';
import { MyGradesView } from './view.js';

class MyGradesController {
  constructor() {
    this._model = new MyGradesModel();
    this._view = new MyGradesView();
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    const courseId = params.get('course');
    if (!courseId || !/^\d+$/.test(courseId)) {
      window.location.href = '/';
      return;
    }
    try {
      const user = await this._model.getMe();
      this._view.showUser(user);
      const asUser = user.isAdmin ? params.get('user') : null;
      this._view.render(await this._model.getMyGrades(courseId, asUser), { preview: asUser });
    } catch (err) {
      this._view.showError(err.status === 403 ? 'You aren\'t in this course.' : err.message);
    }
  }
}

new MyGradesController().init();
