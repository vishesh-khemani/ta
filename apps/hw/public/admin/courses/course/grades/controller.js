import { GradesModel } from './model.js';
import { GradesView } from './view.js';

class GradesController {
  constructor() {
    this._model = new GradesModel();
    this._view = new GradesView();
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

    try {
      const { course } = await this._model.getCourse(id);
      this._view.renderCourse(course);
    } catch (err) {
      this._view.showError(err.message);
      return;
    }

    this._view.onSaveSettings(async (settings) => {
      await this._model.saveSettings(this._courseId, settings);
      // Canvas data is cached on the server, so reloading is cheap.
      await this._load();
    });
    this._view.onCreateGithubColumn(async () => {
      await this._model.createGithubColumn(this._courseId);
      await this._load({ refresh: true });
    });
    this._view.onRefresh(() => this._load({ refresh: true }));

    await this._load();
  }

  async _load({ refresh = false } = {}) {
    this._view.showLoading(refresh);
    try {
      this._view.renderGrades(await this._model.getGrades(this._courseId, { refresh }));
    } catch (err) {
      this._view.showError(err.message);
    }
  }
}

new GradesController().init();
