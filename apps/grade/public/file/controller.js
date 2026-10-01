import { FileViewModel } from './model.js';
import { FileView } from './view.js';

class FileViewController {
  constructor() {
    this._model = new FileViewModel();
    this._view = new FileView();
    this._page = 0;
    this._pageSize = 10;
    this._repos = [];
    this._pinnedRepos = new Set();
    this._courseId = null;
    this._assignmentId = null;
    this._filePath = null;
    this._prefix = '';
    this._totalPoints = null;
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    const courseId = params.get('courseId');
    const assignmentId = params.get('assignmentId');
    const filePath = params.get('path');

    if (!courseId || !assignmentId || !filePath) {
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
    const backUrl = params.get('back') ?? null;
    this._view.setHeader(courseId, assignmentId, courseName, assignment.repo_prefix ?? 'Assignment', filePath, backUrl);
    this._view.renderLoading();

    const reposParam = params.get('repos');
    let repos, filePointsData;
    try {
      const reposPromise = reposParam
        ? Promise.resolve({ repos: reposParam.split(',').map(repo => ({ repo })) })
        : this._model.getClonedRepos(courseId, assignmentId);
      ([{ repos }, { filePoints: filePointsData }] = await Promise.all([
        reposPromise,
        this._model.getFilePoints(courseId, assignmentId).catch(() => ({ filePoints: [] })),
      ]));
    } catch (err) {
      this._view.renderError(err.message);
      return;
    }
    this._totalPoints = (filePointsData ?? []).find(fp => fp.file_path === filePath)?.total_points ?? null;

    if (!repos || repos.length === 0) {
      this._view.renderEmpty();
      return;
    }

    this._repos = repos;
    this._courseId = courseId;
    this._assignmentId = assignmentId;
    this._filePath = filePath;
    this._prefix = assignment.repo_prefix ?? '';

    await this._loadPage();
  }

  _currentPageRepos() {
    const { _page: page, _pageSize: pageSize, _repos: repos, _pinnedRepos: pinned } = this;
    const pinnedList = repos.filter(r => pinned.has(r.repo));
    const unpinnedList = repos.filter(r => !pinned.has(r.repo));
    return [...pinnedList, ...unpinnedList.slice(page * pageSize, (page + 1) * pageSize)];
  }

  async _loadPage() {
    const { _page: page, _pageSize: pageSize, _repos: repos, _pinnedRepos: pinned } = this;
    const unpinnedTotal = repos.filter(r => !pinned.has(r.repo)).length;
    const pageRepos = this._currentPageRepos();

    const repoData = await Promise.all(
      pageRepos.map(async ({ repo }) => {
        const [data, { comments, suggestions }, testResult] = await Promise.all([
          this._model.getFileContent(this._courseId, this._assignmentId, repo, this._filePath)
            .catch(err => ({ error: err.message })),
          this._model.getComments(this._courseId, this._assignmentId, repo, this._filePath)
            .catch(() => ({ comments: [], suggestions: [] })),
          this._model.getTestResult(this._courseId, this._assignmentId, repo)
            .catch(() => null),
        ]);
        return { repo, data, comments, suggestions, testResult };
      })
    );

    const callbacks = Object.fromEntries(
      pageRepos.map(({ repo }) => [repo, {
        onCommentSave: (line, body, pts, existingId) =>
          this._saveComment(repo, line, body, pts, existingId),
        onCommentDelete: (id) =>
          this._deleteComment(repo, id),
      }])
    );

    this._view.renderFileView(this._filePath, repoData, this._prefix, callbacks, {
      page,
      pageSize,
      total: unpinnedTotal,
      pinnedRepos: pinned,
      totalPoints: this._totalPoints,
      onPageChange: (p) => { this._page = p; this._loadPage(); },
      onPageSizeChange: (s) => { this._pageSize = s; this._page = 0; this._loadPage(); },
      onPin: (repo) => {
        if (this._pinnedRepos.has(repo)) {
          this._pinnedRepos.delete(repo);
        } else {
          this._pinnedRepos.add(repo);
        }
        this._loadPage();
      },
    });
  }

  async _saveComment(repo, lineNumber, body, points, existingId) {
    const { _courseId: c, _assignmentId: a, _filePath: f } = this;
    try {
      if (existingId != null) {
        await this._model.updateComment(c, a, repo, existingId, { body, points });
        await this._refreshAllRepos();
      } else {
        await this._model.createComment(c, a, repo, { filePath: f, lineNumber, body, points });
        await this._refreshRepo(repo);
      }
    } catch (err) {
      console.error('Failed to save comment:', err.message);
    }
  }

  async _refreshAllRepos() {
    await Promise.all(this._currentPageRepos().map(({ repo }) => this._refreshRepo(repo)));
  }

  async _deleteComment(repo, id) {
    const { _courseId: c, _assignmentId: a, _filePath: f } = this;
    try {
      await this._model.deleteComment(c, a, repo, id);
      await this._refreshRepo(repo);
    } catch (err) {
      console.error('Failed to delete comment:', err.message);
    }
  }

  async _refreshRepo(repo) {
    const { _courseId: c, _assignmentId: a, _filePath: f } = this;
    const [data, { comments, suggestions }] = await Promise.all([
      this._model.getFileContent(c, a, repo, f).catch(err => ({ error: err.message })),
      this._model.getComments(c, a, repo, f).catch(() => ({ comments: [], suggestions: [] })),
    ]);
    this._view.updateRepoSection(repo, data, comments, suggestions, {
      totalPoints: this._totalPoints,
      onCommentSave: (line, body, pts, existingId) => this._saveComment(repo, line, body, pts, existingId),
      onCommentDelete: (id) => this._deleteComment(repo, id),
    });
  }
}

new FileViewController().init();
