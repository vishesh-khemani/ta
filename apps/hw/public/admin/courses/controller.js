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
    this._view.onSubmit(course => this._onCreate(course));
    this._view.onEditSave(course => this._onEdit(course));
    this._view.onDelete((id) => this._onDelete(id));
    this._view.onArchive((id) => this._onSetArchived(id, true));
    this._view.onUnarchive((id) => this._onSetArchived(id, false));
    await this._loadCourses();
  }

  async _loadCourses() {
    const { courses } = await this._model.listCourses();
    this._view.renderCourses(courses);
  }

  async _onCreate(course) {
    this._view.clearError();
    this._view.setLoading(true);
    try {
      await this._model.createCourse(course);
      this._view.hideForm();
      await this._loadCourses();
    } catch (err) {
      this._view.showError(err.message);
    } finally {
      this._view.setLoading(false);
    }
  }

  async _onEdit(course) {
    this._view.clearError();
    try {
      await this._model.updateCourse(course);
      await this._loadCourses();
    } catch (err) {
      // The create form (and its error line) may be closed: show it on the card.
      this._view.showCardError(course.id, err.message);
    }
  }

  async _onSetArchived(id, archived) {
    this._view.clearError();
    try {
      await (archived ? this._model.archiveCourse(id) : this._model.unarchiveCourse(id));
      await this._loadCourses();
    } catch (err) {
      this._view.showCardError(id, err.message);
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
