import { StudentModel } from './model.js';
import { StudentView } from './view.js';

class StudentController {
  constructor() {
    this._model = new StudentModel();
    this._view = new StudentView();
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    const courseId = params.get('courseId');
    const assignmentId = params.get('assignmentId');
    const repo = params.get('repo');

    if (!courseId || !assignmentId || !repo) {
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

    let course, assignment;
    try {
      ([{ course }, { assignment }] = await Promise.all([
        this._model.getCourse(courseId),
        this._model.getAssignment(courseId, assignmentId),
      ]));
    } catch (err) {
      this._view.renderError(err.message);
      return;
    }

    const courseName = course.name ?? course.github_org;
    this._view.setBackLink(courseId, assignmentId, courseName, assignment.repo_prefix ?? 'Assignment');
    const githubUser = stripPrefix(repo, assignment.repo_prefix ?? '');
    this._view.setTitle(githubUser, repo, course.github_org ?? null);
    this._view.renderLoading();
    this._view.renderActivity(null);
    this._model.getActivity(assignmentId, githubUser)
      .then(data => this._view.renderActivity(data))
      .catch(err => this._view.renderActivity({ error: err.message }));

    await this._loadTree(courseId, assignmentId, repo);
    const openFile = params.get('file');
    if (openFile && this._onFileClick) this._onFileClick(openFile);
  }

  async _loadTree(courseId, assignmentId, repo) {
    try {
      const [result, { filePoints }, { scores, commentCounts }, feedbackPush] = await Promise.all([
        this._model.getRepoTree(courseId, assignmentId, repo),
        this._model.getFilePoints(courseId, assignmentId).catch(() => ({ filePoints: [] })),
        this._model.getScores(courseId, assignmentId).catch(() => ({ scores: [], commentCounts: [] })),
        this._model.getFeedbackStatus(courseId, assignmentId, repo).catch(() => null),
      ]);
      if (result === null) {
        this._view.renderNotCloned(() => this._clone(courseId, assignmentId, repo));
      } else {
        const filePointsMap = new Map(filePoints.map(fp => [fp.file_path, fp]));
        this._courseId = courseId;
        this._assignmentId = assignmentId;
        this._repo = repo;
        this._filePointsMap = filePointsMap;
        this._onFileClick = (filePath) => this._loadFile(courseId, assignmentId, repo, filePath);
        this._view.setClonedAt(result.cloned_at ?? null, () => this._clone(courseId, assignmentId, repo, true));
        this._view.setLastFeedbackPush(feedbackPush);
        this._view.onPostFeedbackClick((includePointsTable) => this._pushFeedback(courseId, assignmentId, repo, includePointsTable));
        this._view.renderRepoExplorer(result.tree, filePointsMap,
          (filePath) => { this._loadFile(courseId, assignmentId, repo, filePath); },
          async (filePath, totalPoints, extraCredit) => {
            try { await this._model.setFilePoints(courseId, assignmentId, filePath, totalPoints, extraCredit); } catch (err) { console.error('Failed to save file points:', err.message); return; }
            if (totalPoints == null) {
              filePointsMap.delete(filePath);
            } else {
              const prev = filePointsMap.get(filePath);
              filePointsMap.set(filePath, { file_path: filePath, total_points: totalPoints, extra_credit: extraCredit ?? prev?.extra_credit ?? false });
            }
            this._refreshScoresSummary();
          },
        );
        this._view.renderScoresSummary(filePointsMap, scores, repo, this._onFileClick, commentCounts);
        const testResult = await this._model.getTestResult(courseId, assignmentId, repo).catch(() => null);
        this._view.renderTestResults(testResult, () => this._runTests(courseId, assignmentId, repo));
        this._view.renderCommentsSection(() => this._model.getAllComments(courseId, assignmentId, repo));
      }
    } catch (err) {
      this._view.renderError(err.message);
    }
  }

  async _refreshScoresSummary() {
    if (!this._courseId || !this._filePointsMap) return;
    const { scores, commentCounts } = await this._model.getScores(this._courseId, this._assignmentId).catch(() => ({ scores: [], commentCounts: [] }));
    this._view.renderScoresSummary(this._filePointsMap, scores, this._repo, this._onFileClick, commentCounts);
  }

  async _loadFile(courseId, assignmentId, repo, filePath, { silent = false } = {}) {
    if (!silent) this._view.renderFileLoading(filePath);
    try {
      const [data, { comments, suggestions }] = await Promise.all([
        this._model.getFileContent(courseId, assignmentId, repo, filePath),
        this._model.getComments(courseId, assignmentId, repo, filePath).catch(() => ({ comments: [], suggestions: [] })),
      ]);
      this._view.renderFileContent(filePath, data, comments, suggestions, {
        onCommentSave: (line, body, points, existingId) =>
          this._saveComment(courseId, assignmentId, repo, filePath, line, body, points, existingId),
        onCommentDelete: (id) =>
          this._deleteComment(courseId, assignmentId, repo, filePath, id),
        viewAllHref: `/file/?courseId=${courseId}&assignmentId=${assignmentId}&path=${encodeURIComponent(filePath)}`,
      });
    } catch (err) {
      this._view.renderFileError(filePath, err.message);
    }
  }

  async _saveComment(courseId, assignmentId, repo, filePath, lineNumber, body, points, existingId) {
    try {
      if (existingId != null) {
        await this._model.updateComment(courseId, assignmentId, repo, existingId, { body, points });
      } else {
        await this._model.createComment(courseId, assignmentId, repo, { filePath, lineNumber, body, points });
      }
      await this._loadFile(courseId, assignmentId, repo, filePath, { silent: true });
      await this._refreshScoresSummary();
    } catch (err) {
      console.error('Failed to save comment:', err.message);
    }
  }

  async _deleteComment(courseId, assignmentId, repo, filePath, id) {
    try {
      await this._model.deleteComment(courseId, assignmentId, repo, id);
      await this._loadFile(courseId, assignmentId, repo, filePath, { silent: true });
      await this._refreshScoresSummary();
    } catch (err) {
      await this._loadFile(courseId, assignmentId, repo, filePath, { silent: true });
      this._view.showFileError(filePath, err.message);
    }
  }

  async _runTests(courseId, assignmentId, repo) {
    this._view.renderTestRunning();
    try {
      const result = await this._model.runTests(courseId, assignmentId, repo);
      this._view.renderTestResults(result, () => this._runTests(courseId, assignmentId, repo));
    } catch (err) {
      this._view.renderTestRunError(err.message);
    }
  }

  async _pushFeedback(courseId, assignmentId, repo, includePointsTable) {
    this._view.renderPostingFeedback();
    try {
      const { results } = await this._model.pushFeedback(courseId, assignmentId, repo, includePointsTable);
      const result = results[0] ?? { status: 'failed', error: 'No result' };
      this._view.renderFeedbackResult(result);
      if (result.status === 'pushed') {
        const push = await this._model.getFeedbackStatus(courseId, assignmentId, repo).catch(() => null);
        this._view.setLastFeedbackPush(push);
      }
    } catch (err) {
      this._view.renderFeedbackError(err.message);
    }
  }

  async _clone(courseId, assignmentId, repo, reclone = false) {
    if (reclone) {
      this._view.renderRecloning();
    } else {
      this._view.renderCloning();
    }
    try {
      await this._model.cloneRepo(courseId, assignmentId, repo, reclone);
      await this._loadTree(courseId, assignmentId, repo);
    } catch (err) {
      this._view.renderCloneError(err.message);
    }
  }
}

function stripPrefix(repo, prefix) {
  const stripped = prefix && repo.startsWith(prefix) ? repo.slice(prefix.length) : repo;
  return stripped.replace(/^-+/, '');
}

new StudentController().init();
