import { CommentsModel } from './model.js';
import { CommentsView } from './view.js';

class CommentsController {
  constructor() {
    this._model = new CommentsModel();
    this._view = new CommentsView();
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    const courseId = params.get('courseId');
    const assignmentId = params.get('assignmentId');

    if (!courseId || !assignmentId) {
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

    this._view.setBackLink(courseId, assignmentId);
    this._view.renderLoading();

    try {
      const [{ course }, { assignment }, comments] = await Promise.all([
        this._model.getCourse(courseId),
        this._model.getAssignment(courseId, assignmentId),
        this._model.getComments(courseId, assignmentId),
      ]);
      this._view.setTitle(assignment, course);
      this._view.renderComments(comments, courseId, assignmentId);
    } catch (err) {
      this._view.renderError(err.message);
    }
  }
}

new CommentsController().init();
