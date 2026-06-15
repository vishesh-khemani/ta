import { AssignmentModel } from './model.js';
import { AssignmentView } from './view.js';

class AssignmentController {
  constructor() {
    this._model = new AssignmentModel();
    this._view = new AssignmentView();
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    const courseId = params.get('courseId');
    const assignmentId = params.get('id');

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

    if (!user?.isAdmin) {
      this._view.renderError('Access denied.');
      return;
    }

    this._view.setBackLink(courseId);
    this._view.renderLoading();

    try {
      const [{ course }, { assignment }] = await Promise.all([
        this._model.getCourse(courseId),
        this._model.getAssignment(courseId, assignmentId),
      ]);
      this._view.setTitle(assignment, course);
      this._view.renderAssignment(assignment);
      this._view.onCloneClick((force) => this._clone(courseId, assignmentId, force));
      this._view.onRunTestsClick(() => this._runTests(courseId, assignmentId));
      this._view.onPostFeedbackClick((repos) => this._pushFeedback(courseId, assignmentId, repos));
      this._view.onPostScoresClick(() => this._postCanvasScores(courseId, assignmentId));
      this._view.onStudentClick((repo) => {
        const params = new URLSearchParams({ courseId, assignmentId, repo });
        window.location.href = `/student/?${params}`;
      });
      const [people, repos, testResults, filePoints, { scores, commentCounts, reusedComments }, feedbackPushes, canvasSettings] = await Promise.all([
        this._model.getAssignmentPeople(assignmentId),
        this._model.getClonedRepos(courseId, assignmentId),
        this._model.getTestResults(courseId, assignmentId),
        this._model.getFilePoints(courseId, assignmentId),
        this._model.getScores(courseId, assignmentId),
        this._model.getFeedbackPushes(courseId, assignmentId),
        this._model.getCanvasSettings(courseId, assignmentId),
      ]);
      this._view.renderStudentTable(people, repos, testResults, filePoints, scores, { courseId, assignmentId }, feedbackPushes, commentCounts, reusedComments);
      this._view.setCanvasAssignmentId(canvasSettings.canvas_assignment_id);
      this._view.onCanvasAssignmentIdChange(id => this._model.setCanvasAssignmentId(courseId, assignmentId, id).catch(() => {}));
    } catch (err) {
      this._view.renderError(err.message);
    }
  }

  async _runTests(courseId, assignmentId) {
    this._view.renderRunningTests();
    try {
      const { results } = await this._model.runTests(courseId, assignmentId);
      this._view.renderTestRunResult(results);
    } catch (err) {
      this._view.renderTestRunError(err.message);
    }
  }

  async _pushFeedback(courseId, assignmentId, repos) {
    this._view.renderPostingFeedback();
    try {
      const { results } = await this._model.pushFeedback(courseId, assignmentId, repos);
      this._view.renderFeedbackResult(results);
      this._view.mergeFeedbackPushes(results);
    } catch (err) {
      this._view.renderFeedbackError(err.message);
    }
  }

  async _postCanvasScores(courseId, assignmentId) {
    this._view.renderPostingScores();
    try {
      const { results } = await this._model.postCanvasScores(courseId, assignmentId);
      this._view.renderPostScoresResult(results);
    } catch (err) {
      this._view.renderPostScoresError(err.message);
    }
  }

  async _clone(courseId, assignmentId, force) {
    this._view.renderCloning();
    try {
      const result = await this._model.cloneRepos(courseId, assignmentId, force);
      this._view.renderCloneResult(result);
    } catch (err) {
      this._view.renderCloneError(err.message);
    }
  }
}

new AssignmentController().init();
