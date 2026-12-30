import { renderUserBadge } from '/user.js';
import { fileScore, totalMax, pointsLabel } from '/scoring.js';

const STATUS_LABELS = {
  PREVIEW: 'Preview',
  PUBLISHED: 'Published',
  LOCKED: 'Locked',
  SOLUTION: 'Solution',
};

const HIDDEN_COLS_KEY = 'grade.assignment.hiddenCols';
const COL_WIDTHS_KEY = 'grade.assignment.colWidths';
const MIN_COL_WIDTH = 40;

export class AssignmentView {
  constructor() {
    this._content = document.getElementById('content');
    this._userBadge = document.getElementById('user-badge');
    this._pageTitle = document.getElementById('page-title');
    this._backLink = document.getElementById('back-link');
    this._rows = [];
    this._sortCol = 'clonedAt';
    this._sortDir = 'desc';
    this._filter = '';
    this._testFilter = '';
    this._suiteFilter = null;
    this._caseFilter = null;
    this._selectedRepos = new Set();
    this._selectionMode = null; // null | 'only' | 'hide'
    this._repoPrefix = '';
    this._filePoints = [];
    this._scoresMap = new Map();
    this._commentedFiles = new Map();
    this._courseId = null;
    this._assignmentId = null;
    this._displayedRows = [];
    this._hiddenCols = loadHiddenColumns();
    this._colWidths = loadColumnWidths();
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  setTitle(assignment, course) {
    const title = assignment.repo_prefix ?? String(assignment.id);
    const courseName = course.name ?? course.github_org;
    document.title = `${title} - ${courseName}`;
    this._pageTitle.textContent = title;
    if (this._backLink) this._backLink.textContent = `← ${courseName}`;
  }

  setBackLink(courseId) {
    if (this._backLink) this._backLink.href = `/course/?id=${courseId}`;
  }

  renderLoading() {
    this._content.innerHTML = '<p>Loading...</p>';
  }

  renderError(msg) {
    this._content.innerHTML = `<p class="error-msg">${escapeHtml(msg)}</p>`;
  }

  renderAssignment(assignment) {
    this._repoPrefix = assignment.repo_prefix ?? '';
    const p = new URLSearchParams(window.location.search);
    this._filter = p.get('filter') ?? '';
    this._testFilter = p.get('testFilter') ?? '';
    this._suiteFilter = this._testFilter === 'suite' ? (p.get('suiteFilter') ?? null) : null;
    this._caseFilter = (this._testFilter === 'suite' && this._suiteFilter) ? (p.get('caseFilter') ?? null) : null;
    const savedSort = (p.has('sortCol') || p.has('sortDir')) ? {} : loadSort();
    this._sortCol = p.get('sortCol') ?? savedSort.col ?? 'clonedAt';
    this._sortDir = p.get('sortDir') ?? savedSort.dir ?? 'desc';
    if (savedSort.col || savedSort.dir) this._syncToUrl();
    const statusLabel = STATUS_LABELS[assignment.status] ?? assignment.status;
    const templateHtml = assignment.template_repo
      ? `<a href="https://github.com/${escapeHtml(assignment.template_repo)}" target="_blank" rel="noreferrer">${escapeHtml(assignment.template_repo)}</a>`
      : '<span class="none" style="color:#bbb">-</span>';
    this._content.innerHTML = `
      <div class="assignment-meta">
        <div class="meta-row"><span class="meta-label">Status</span><span class="status status-${assignment.status.toLowerCase()}">${escapeHtml(statusLabel)}</span></div>
        <div class="meta-row"><span class="meta-label">Template</span>${templateHtml}</div>
        <div class="meta-row"><span class="meta-label">Repo prefix</span><code>${escapeHtml(assignment.repo_prefix ?? '-')}</code></div>
      </div>
      <div class="controls-panel">
        <div class="action-controls">
          <div class="action-row">
            <span class="action-label">Clone</span>
            <button id="clone-btn" class="action-btn clone-btn">Clone Repos</button>
            <label class="force-label"><input type="checkbox" id="force-checkbox"> Re-clone existing repos</label>
          </div>
          <div id="clone-result"></div>
          <div class="action-row action-row--sep">
            <span class="action-label">Tests</span>
            <button id="run-tests-btn" class="action-btn run-tests-btn">Run Tests</button>
            <span id="test-run-status" class="test-run-status"></span>
          </div>
          <div class="action-row action-row--sep">
            <span class="action-label">Feedback</span>
            <button id="post-feedback-btn" class="action-btn post-feedback-btn">Post Feedback</button>
            <label class="points-table-opt"><input type="checkbox" id="include-points-table" checked> Include points table</label>
            <span id="feedback-status" class="feedback-status"></span>
          </div>
          <div id="feedback-result"></div>
        </div>
        <div id="reused-comments-wrap" hidden>
          <div class="reused-comments-header">
            <span class="action-label">Top</span>
            <input type="number" id="reused-comments-n" class="reused-comments-n" value="3" min="1">
            <span class="reused-comments-label">most-used comments</span>
          </div>
          <ol id="reused-comments-list" class="reused-comments-list"></ol>
        </div>
      </div>
      <div class="student-table-wrap">
        <div class="table-toolbar">
          <input type="search" id="student-filter" class="student-filter" placeholder="Filter by GitHub..." />
          <select id="test-filter-select" class="test-filter-select">
            <option value="">All tests</option>
            <option value="passed">Passed</option>
            <option value="failed">Any failure</option>
            <option value="error">Error</option>
            <option value="none">No results</option>
            <option value="suite">Specific suite...</option>
          </select>
          <details id="col-picker" class="col-picker">
            <summary class="col-picker-btn">Columns</summary>
            <div id="col-picker-menu" class="col-picker-menu"></div>
          </details>
        </div>
        <div id="selection-bar" class="selection-bar" hidden>
          <span id="sel-count" class="sel-count"></span>
          <button id="sel-only-btn" class="sel-btn">Show only</button>
          <button id="sel-hide-btn" class="sel-btn">Hide selected</button>
          <button id="sel-clear-btn" class="sel-btn">Clear</button>
        </div>
        <div class="student-table-scroll">
        <table class="student-table">
          <thead>
            <tr>
              <th class="col-select"><input type="checkbox" id="select-all-cb"></th>
              <th class="sortable" data-col="github_user" data-ck="github">GitHub <span class="sort-icon">⇅</span></th>
              <th class="sortable" data-col="role" data-ck="role">Role <span class="sort-icon">⇅</span></th>
              <th class="sortable" data-col="accepted" data-ck="accepted">Accepted <span class="sort-icon">⇅</span></th>
              <th class="sortable sort-active" data-col="clonedAt" data-ck="clonedAt">Cloned At <span class="sort-icon">↓</span></th>
              <th class="sortable" data-col="lastCommitAt" data-ck="lastCommitAt">Last Commit <span class="sort-icon">⇅</span></th>
              <th class="sortable" data-col="testStatus" data-ck="testStatus">Tests <span class="sort-icon">⇅</span></th>
              <th class="sortable" data-col="feedbackAt" data-ck="feedbackAt"><a class="comments-link file-col-link" href="#">Feedback</a> <span class="sort-icon">⇅</span></th>
              <th class="sortable" data-col="activityFlags" data-ck="activityFlags" title="Edit-activity flags from the hw workspace: code saved without being typed, blocked or large pastes, very fast typing, little active time">Flags <span class="sort-icon">⇅</span></th>
            </tr>
          </thead>
          <tbody id="student-tbody">
            <tr><td colspan="9" class="table-empty">Loading...</td></tr>
          </tbody>
        </table>
        </div>
      </div>
    `;
    this._setupTableListeners();
    this._addColumnResizers();
  }

  onStudentClick(handler) {
    this._onStudentClick = handler;
  }

  onRunTestsClick(handler) {
    const btn = document.getElementById('run-tests-btn');
    if (btn) btn.addEventListener('click', () => handler());
  }

  onPostFeedbackClick(handler) {
    const btn = document.getElementById('post-feedback-btn');
    if (btn) btn.addEventListener('click', () => {
      const repos = this._selectedRepos.size > 0
        ? [...this._selectedRepos]
        : this._displayedRows.filter(r => r.repo).map(r => r.repo);
      handler(repos, document.getElementById('include-points-table')?.checked ?? true);
    });
  }


  renderPostingFeedback() {
    const btn = document.getElementById('post-feedback-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Posting...'; }
    const el = document.getElementById('feedback-result');
    if (el) el.innerHTML = '';
  }

  renderFeedbackResult(results) {
    const btn = document.getElementById('post-feedback-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Post Feedback'; }
    const pushed = results.filter(r => r.status === 'pushed').length;
    const skipped = results.filter(r => r.status === 'skipped').length;
    const failed = results.filter(r => r.status === 'failed');
    const parts = [];
    if (pushed) parts.push(`${pushed} pushed`);
    if (skipped) parts.push(`${skipped} skipped`);
    if (failed.length) parts.push(`${failed.length} failed`);
    let html = `<span class="feedback-result-msg">${escapeHtml(parts.join(', ') || 'Done')}</span>`;
    if (failed.length) {
      html += '<ul class="feedback-errors">' + failed.map(r =>
        `<li><code>${escapeHtml(r.repo)}</code>: ${escapeHtml(r.error ?? 'unknown error')}</li>`
      ).join('') + '</ul>';
    }
    const el = document.getElementById('feedback-result');
    if (el) el.innerHTML = html;
  }

  renderFeedbackError(msg) {
    const btn = document.getElementById('post-feedback-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Post Feedback'; }
    const el = document.getElementById('feedback-result');
    if (el) el.innerHTML = `<span class="error-msg">${escapeHtml(msg)}</span>`;
  }

  _renderReusedCommentsList() {
    const list = document.getElementById('reused-comments-list');
    const nInput = document.getElementById('reused-comments-n');
    if (!list) return;
    const n = Math.max(1, parseInt(nInput?.value ?? '3', 10) || 1);
    const items = (this._reusedComments ?? []).slice(0, n);
    list.innerHTML = items.map(({ body, points, file_path, count, posted_count }) => {
      const pts = points != null ? ` <span class="reused-pts">(${points > 0 ? '+' : ''}${points}pts)</span>` : '';
      const fname = escapeHtml(file_path.split('/').pop());
      const posted = posted_count === count
        ? ' <span class="reused-posted reused-posted--all">all posted</span>'
        : posted_count > 0
          ? ` <span class="reused-posted">${posted_count}/${count} posted</span>`
          : '';
      return `<li><span class="reused-count">${count}x</span> <span class="reused-file">${fname}</span>${pts}${posted} ${escapeHtml(body)}</li>`;
    }).join('');
  }

  mergeFeedbackPushes(results) {
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const pushed = new Set(results.filter(r => r.status === 'pushed').map(r => r.repo));
    if (pushed.size === 0) return;
    this._rows = this._rows.map(r => r.repo && pushed.has(r.repo) ? { ...r, feedbackAt: now, feedbackUnposted: false } : r);
    this._refreshTableBody();
  }

  renderRunningTests() {
    const btn = document.getElementById('run-tests-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Running...'; }
    const status = document.getElementById('test-run-status');
    if (status) status.textContent = '';
  }

  renderTestProgress(event) {
    const status = document.getElementById('test-run-status');
    if (event.type === 'start') {
      this._testProgress = { done: 0, total: event.total };
    } else if (event.type === 'progress' && status) {
      const { done, total } = this._testProgress;
      status.textContent = `Running tests ${done + 1} / ${total} \u2014 ${this._stripPrefix(event.repo)}`;
    } else if (event.type === 'result') {
      this._testProgress.done++;
      this.mergeTestResults([event.result]);
    }
  }

  renderTestRunResult(results) {
    const btn = document.getElementById('run-tests-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Run Tests'; }
    const passed = results.filter(r => isPassed(r)).length;
    const status = document.getElementById('test-run-status');
    if (status) status.textContent = `${passed} / ${results.length} passed`;
    this.mergeTestResults(results);
  }

  renderTestRunError(msg) {
    const btn = document.getElementById('run-tests-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Run Tests'; }
    const status = document.getElementById('test-run-status');
    if (status) status.innerHTML = `<span class="error-msg">${escapeHtml(msg)}</span>`;
  }

  mergeTestResults(results) {
    const byRepo = new Map(results.map(r => [r.repo, r]));
    this._rows = this._rows.map(r => {
      if (!r.repo) return r;
      const tr = byRepo.get(r.repo);
      if (!tr) return r;
      return { ...r, testResult: tr, testStatus: testStatusKey(tr) };
    });
    this._refreshSecondaryFilters();
    this._refreshTableBody();
  }

  onCloneClick(handler) {
    const btn = document.getElementById('clone-btn');
    if (btn) btn.addEventListener('click', () => {
      const force = document.getElementById('force-checkbox')?.checked ?? false;
      handler(force);
    });
  }

  renderCloning() {
    const btn = document.getElementById('clone-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Cloning...'; }
    const el = document.getElementById('clone-result');
    if (el) el.innerHTML = '<p class="clone-summary">Listing repos\u2026</p>';
  }

  renderCloneProgress(event) {
    const el = document.getElementById('clone-result');
    if (event.type === 'start') {
      this._cloneProgress = { done: 0, total: event.total };
    } else if (event.type === 'progress' && el) {
      const { done, total } = this._cloneProgress;
      el.innerHTML = `<p class="clone-summary">Cloning ${done + 1} / ${total} \u2014 ${escapeHtml(this._stripPrefix(event.repo))}</p>`;
    } else if (event.type === 'result') {
      this._cloneProgress.done++;
    }
  }

  renderStudentTable(people, repos, testResults = [], filePoints = [], scores = [], { courseId, assignmentId } = {}, feedbackPushes = [], commentCounts = [], reusedComments = []) {
    const cloneMap = new Map(repos.map(r => [r.repo, r.cloned_at]));
    const lastCommitMap = new Map(repos.map(r => [r.repo, r.last_commit_at ?? null]));
    const testMap = new Map(testResults.map(r => [r.repo, r]));
    const feedbackMap = new Map(feedbackPushes.map(p => [p.repo, p]));
    this._filePoints = filePoints;
    this._courseId = courseId ?? null;
    this._assignmentId = assignmentId ?? null;
    this._scoresMap = new Map();
    for (const { repo, file_path, delta } of scores) {
      if (!this._scoresMap.has(repo)) this._scoresMap.set(repo, new Map());
      this._scoresMap.get(repo).set(file_path, delta);
    }
    this._commentedFiles = new Map();
    for (const { repo, file_path } of commentCounts) {
      if (!this._commentedFiles.has(repo)) this._commentedFiles.set(repo, new Set());
      this._commentedFiles.get(repo).add(file_path);
    }
    this._reusedComments = reusedComments;
    const reusedWrap = document.getElementById('reused-comments-wrap');
    if (reusedWrap) {
      reusedWrap.hidden = reusedComments.length === 0;
      this._renderReusedCommentsList();
      const nInput = document.getElementById('reused-comments-n');
      nInput?.removeEventListener('input', this._onReusedNInput);
      this._onReusedNInput = () => this._renderReusedCommentsList();
      nInput?.addEventListener('input', this._onReusedNInput);
    }
    this._rows = people.map(p => {
      const repo = (this._repoPrefix && p.github_user)
        ? `${this._repoPrefix}-${p.github_user}`
        : null;
      const fileScores = {};
      let totalScore = null;
      if (repo) {
        const cloned = cloneMap.has(repo);
        let sum = 0;
        for (let i = 0; i < filePoints.length; i++) {
          const score = cloned ? fileScore(filePoints[i], this._scoresMap.get(repo)?.get(filePoints[i].file_path) ?? 0) : 0;
          fileScores[`fileScore_${i}`] = score;
          sum += score;
        }
        if (filePoints.length > 0) totalScore = sum;
      }
      return {
        repo,
        github_user: p.github_user ?? null,
        role: formatRole(p.role ?? null),
        accepted: p.accepted ?? false,
        clonedAt: repo ? (cloneMap.get(repo) ?? null) : null,
        lastCommitAt: repo ? (lastCommitMap.get(repo) ?? null) : null,
        testResult: repo ? (testMap.get(repo) ?? null) : null,
        testStatus: testStatusKey(repo ? (testMap.get(repo) ?? null) : null),
        feedbackAt: repo ? (feedbackMap.get(repo)?.pushed_at ?? null) : null,
        feedbackUnposted: repo ? (feedbackMap.get(repo)?.has_unposted ?? false) : false,
        ...fileScores,
        totalScore,
      };
    }).map(r => withActivity(r, this._activityByUser));
    this._refreshFilePointsHeader();
    this._refreshSecondaryFilters();
    this._refreshTableBody();
    this._updateSortHeaders();
    this._applyColumnWidths();
  }

  // hw's activity summary: per student flag counts. Rows without activity show '-'.
  setActivitySummary({ students }) {
    const byUser = new Map(students.map(s => [s.github_user.toLowerCase(), s]));
    this._activityByUser = byUser;
    this._rows = (this._rows ?? []).map(r => withActivity(r, byUser));
    this._refreshTableBody();
  }

  renderCloneResult(result) {
    const btn = document.getElementById('clone-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Clone Repos'; }

    const { results = [] } = result;
    const el = document.getElementById('clone-result');

    if (results.length === 0) {
      if (el) el.innerHTML = '<p class="empty-msg">No matching repos found.</p>';
      return;
    }

    const cloned = results.filter(r => r.status === 'cloned').length;
    const skipped = results.filter(r => r.status === 'skipped').length;
    const errors = results.filter(r => r.status === 'error').length;
    if (el) {
      el.innerHTML = `<p class="clone-summary">${cloned} cloned, ${skipped} already present${errors ? `, ${errors} errors` : ''}</p>`;
    }

    const cloneByRepo = new Map(results.map(r => [r.repo, r]));
    this._rows = this._rows.map(r => {
      if (!r.repo) return r;
      const cr = cloneByRepo.get(r.repo);
      if (!cr) return r;
      return { ...r, clonedAt: cr.cloned_at ?? r.clonedAt, lastCommitAt: cr.last_commit_at ?? r.lastCommitAt };
    });
    // Add repos from results not in the people list
    const existingRepos = new Set(this._rows.map(r => r.repo).filter(Boolean));
    for (const r of results) {
      if (!existingRepos.has(r.repo)) {
        this._rows.push({
          repo: r.repo,
          name: null,
          github_user: this._stripPrefix(r.repo),
          accepted: false,
          clonedAt: r.cloned_at ?? null,
          lastCommitAt: r.last_commit_at ?? null,
        });
      }
    }
    this._refreshTableBody();
  }

  renderCloneError(msg) {
    const btn = document.getElementById('clone-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Clone Repos'; }
    const el = document.getElementById('clone-result');
    if (el) el.innerHTML = `<p class="error-msg">${escapeHtml(msg)}</p>`;
  }

  _stripPrefix(repo) {
    const stripped = this._repoPrefix && repo.startsWith(this._repoPrefix)
      ? repo.slice(this._repoPrefix.length)
      : repo;
    return stripped.replace(/^-+/, '');
  }

  _failingSuiteMap() {
    const map = new Map();
    for (const r of this._rows) {
      if (!r.testResult) continue;
      for (const s of allSuites(r.testResult)) {
        if ((s.failures ?? 0) + (s.errors ?? 0) === 0) continue;
        if (!map.has(s.name)) map.set(s.name, new Set());
        for (const c of (s.cases ?? [])) {
          if (c.status === 'failed' || c.status === 'error') map.get(s.name).add(c.name);
        }
      }
    }
    return map;
  }

  _refreshSecondaryFilters() {
    document.getElementById('suite-select')?.remove();
    document.getElementById('case-select')?.remove();
    if (this._testFilter !== 'suite') return;

    const toolbar = document.querySelector('.table-toolbar');
    if (!toolbar) return;

    const suiteMap = this._failingSuiteMap();

    const suiteSelect = document.createElement('select');
    suiteSelect.id = 'suite-select';
    suiteSelect.className = 'test-filter-select';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Select suite...';
    suiteSelect.appendChild(placeholder);
    for (const name of [...suiteMap.keys()].sort()) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      suiteSelect.appendChild(opt);
    }
    // Validate stored suite still exists
    if (this._suiteFilter && !suiteMap.has(this._suiteFilter)) this._suiteFilter = null;
    suiteSelect.value = this._suiteFilter ?? '';
    suiteSelect.addEventListener('change', e => {
      this._suiteFilter = e.target.value || null;
      this._caseFilter = null;
      this._syncToUrl();
      this._refreshSecondaryFilters();
      this._refreshTableBody();
    });
    toolbar.appendChild(suiteSelect);

    if (!this._suiteFilter) return;
    const caseNames = suiteMap.get(this._suiteFilter);
    if (!caseNames || caseNames.size === 0) return;

    const caseSelect = document.createElement('select');
    caseSelect.id = 'case-select';
    caseSelect.className = 'test-filter-select';
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'All failures';
    caseSelect.appendChild(allOpt);
    for (const name of [...caseNames].sort()) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      caseSelect.appendChild(opt);
    }
    // Validate stored case still exists
    if (this._caseFilter && !caseNames.has(this._caseFilter)) this._caseFilter = null;
    caseSelect.value = this._caseFilter ?? '';
    caseSelect.addEventListener('change', e => {
      this._caseFilter = e.target.value || null;
      this._syncToUrl();
      this._refreshTableBody();
    });
    toolbar.appendChild(caseSelect);
  }

  _updateSelectionBar() {
    const bar = document.getElementById('selection-bar');
    if (!bar) return;
    const n = this._selectedRepos.size;
    bar.hidden = n === 0 && this._selectionMode === null;
    const countEl = bar.querySelector('#sel-count');
    if (countEl) countEl.textContent = `${n} selected`;
    bar.querySelector('#sel-only-btn')?.classList.toggle('sel-btn-active', this._selectionMode === 'only');
    bar.querySelector('#sel-hide-btn')?.classList.toggle('sel-btn-active', this._selectionMode === 'hide');
  }

  _updateSelectAllCheckbox() {
    const cb = document.getElementById('select-all-cb');
    if (!cb) return;
    const visibleRepos = this._displayedRows.filter(r => r.repo).map(r => r.repo);
    if (visibleRepos.length === 0) { cb.checked = false; cb.indeterminate = false; return; }
    const n = visibleRepos.filter(r => this._selectedRepos.has(r)).length;
    if (n === 0) { cb.checked = false; cb.indeterminate = false; }
    else if (n === visibleRepos.length) { cb.checked = true; cb.indeterminate = false; }
    else { cb.checked = false; cb.indeterminate = true; }
  }

  _setupTableListeners() {
    const filterInput = document.getElementById('student-filter');
    if (filterInput) {
      filterInput.value = this._filter;
      filterInput.addEventListener('input', e => {
        this._filter = e.target.value.toLowerCase();
        this._syncToUrl();
        this._refreshTableBody();
      });
    }
    const testSelect = document.getElementById('test-filter-select');
    if (testSelect) {
      testSelect.value = this._testFilter;
      testSelect.addEventListener('change', e => {
        this._testFilter = e.target.value;
        if (this._testFilter !== 'suite') { this._suiteFilter = null; this._caseFilter = null; }
        this._syncToUrl();
        this._refreshSecondaryFilters();
        this._refreshTableBody();
      });
    }
    const colPicker = document.getElementById('col-picker');
    if (colPicker) {
      colPicker.addEventListener('change', e => {
        const key = e.target.dataset?.ck;
        if (!key) return;
        if (e.target.checked) this._hiddenCols.delete(key);
        else this._hiddenCols.add(key);
        this._saveHiddenColumns();
        this._applyHiddenColumns();
        this._applyColumnWidths();
      });
      document.addEventListener('click', e => {
        if (colPicker.open && !colPicker.contains(e.target)) colPicker.open = false;
      });
      this._renderColumnPicker();
    }
    const tbody = document.getElementById('student-tbody');
    if (tbody) {
      tbody.addEventListener('click', e => {
        if (e.target.matches('input.row-select-cb')) {
          e.stopPropagation();
          const repo = e.target.dataset.repo;
          if (e.target.checked) this._selectedRepos.add(repo);
          else this._selectedRepos.delete(repo);
          this._updateSelectionBar();
          this._updateSelectAllCheckbox();
          if (this._selectionMode !== null) this._refreshTableBody();
          return;
        }
        const cell = e.target.closest('.col-github');
        if (!cell) return;
        const tr = cell.closest('tr[data-repo]');
        if (!tr) return;
        this._onStudentClick?.(tr.dataset.repo);
      });
    }
    const selectAllCb = document.getElementById('select-all-cb');
    if (selectAllCb) {
      selectAllCb.addEventListener('change', () => {
        const visibleRepos = this._displayedRows.filter(r => r.repo).map(r => r.repo);
        if (selectAllCb.checked) visibleRepos.forEach(r => this._selectedRepos.add(r));
        else visibleRepos.forEach(r => this._selectedRepos.delete(r));
        this._updateSelectionBar();
        if (this._selectionMode !== null) this._refreshTableBody();
        else {
          tbody?.querySelectorAll('input.row-select-cb').forEach(cb => {
            cb.checked = this._selectedRepos.has(cb.dataset.repo);
          });
        }
      });
    }
    const selOnlyBtn = document.getElementById('sel-only-btn');
    if (selOnlyBtn) {
      selOnlyBtn.addEventListener('click', () => {
        this._selectionMode = this._selectionMode === 'only' ? null : 'only';
        this._updateSelectionBar();
        this._refreshTableBody();
      });
    }
    const selHideBtn = document.getElementById('sel-hide-btn');
    if (selHideBtn) {
      selHideBtn.addEventListener('click', () => {
        this._selectionMode = this._selectionMode === 'hide' ? null : 'hide';
        this._updateSelectionBar();
        this._refreshTableBody();
      });
    }
    const selClearBtn = document.getElementById('sel-clear-btn');
    if (selClearBtn) {
      selClearBtn.addEventListener('click', () => {
        this._selectedRepos.clear();
        this._selectionMode = null;
        this._updateSelectionBar();
        this._refreshTableBody();
      });
    }
    const thead = document.querySelector('.student-table thead');
    if (thead) {
      thead.addEventListener('mousedown', e => {
        const handle = e.target.closest('.col-resizer');
        if (handle) this._startColumnResize(e, handle.closest('th'));
      });
      thead.addEventListener('dblclick', e => {
        const handle = e.target.closest('.col-resizer');
        if (!handle) return;
        this._colWidths.delete(handle.closest('th').dataset.ck);
        this._saveColumnWidths();
        this._applyColumnWidths();
      });
      thead.addEventListener('click', e => {
        if (e.target.closest('.col-resizer')) return;
        if (e.target.closest('.file-col-link')) {
          e.preventDefault();
          if (e.target.closest('.comments-link')) {
            if (this._courseId && this._assignmentId) {
              window.location.href = `/comments/?courseId=${this._courseId}&assignmentId=${this._assignmentId}`;
            }
            return;
          }
          const th = e.target.closest('th[data-file-path]');
          if (!th || !this._courseId || !this._assignmentId) return;
          const filePath = th.dataset.filePath;
          const repos = this._displayedRows.filter(r => r.repo).map(r => r.repo);
          const params = new URLSearchParams({ courseId: this._courseId, assignmentId: this._assignmentId, path: filePath });
          if (repos.length) params.set('repos', repos.join(','));
          params.set('back', window.location.href);
          window.location.href = `/file/?${params}`;
          return;
        }
        const th = e.target.closest('th[data-col]');
        if (!th) return;
        const col = th.dataset.col;
        if (this._sortCol === col) {
          this._sortDir = this._sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          this._sortCol = col;
          this._sortDir = 'asc';
        }
        saveSort(this._sortCol, this._sortDir);
        this._syncToUrl();
        this._updateSortHeaders();
        this._refreshTableBody();
      });
    }
  }

  _refreshFilePointsHeader() {
    const thead = document.querySelector('.student-table thead tr');
    if (!thead) return;
    thead.querySelectorAll('.col-file-pts, .col-total-score').forEach(th => th.remove());
    this._filePoints.forEach((points, i) => {
      const { file_path } = points;
      const th = document.createElement('th');
      th.className = 'col-file-pts sortable';
      th.dataset.col = `fileScore_${i}`;
      th.dataset.filePath = file_path;
      th.dataset.ck = fileColKey(file_path);
      if (this._courseId && this._assignmentId) {
        th.innerHTML = `<a href="#" class="file-col-link" title="${escapeHtml(file_path)}">${escapeHtml(file_path.split('/').pop())} (${escapeHtml(pointsLabel(points))})</a> <span class="sort-icon">⇅</span>`;
      } else {
        th.title = file_path;
        th.innerHTML = `${escapeHtml(file_path.split('/').pop())} (${escapeHtml(pointsLabel(points))}) <span class="sort-icon">⇅</span>`;
      }
      thead.appendChild(th);
    });
    if (this._filePoints.length > 0) {
      const th = document.createElement('th');
      th.className = 'col-total-score sortable';
      th.dataset.col = 'totalScore';
      th.dataset.ck = 'totalScore';
      th.innerHTML = `Total <span class="sort-icon">⇅</span>`;
      thead.appendChild(th);
    }
    this._renderColumnPicker();
    this._addColumnResizers();
  }

  _addColumnResizers() {
    document.querySelectorAll('.student-table thead th[data-ck]').forEach(th => {
      if (th.querySelector('.col-resizer')) return;
      const handle = document.createElement('span');
      handle.className = 'col-resizer';
      handle.title = 'Drag to resize, double-click to reset';
      th.appendChild(handle);
    });
  }

  _visibleHeaderCells() {
    return [...document.querySelectorAll('.student-table thead th')].filter(th => th.offsetParent !== null);
  }

  // Measures natural widths, overrides with saved ones, and pins them with a fixed layout.
  _applyColumnWidths() {
    const table = document.querySelector('.student-table');
    if (!table) return;
    const ths = [...table.querySelectorAll('thead th')];
    table.classList.remove('cols-fixed');
    table.style.width = '';
    ths.forEach(th => { th.style.width = ''; });
    if (this._colWidths.size === 0) return;
    const visible = this._visibleHeaderCells();
    const widths = visible.map(th => this._colWidths.get(th.dataset.ck) ?? th.offsetWidth);
    visible.forEach((th, i) => { th.style.width = `${widths[i]}px`; });
    table.style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
    table.classList.add('cols-fixed');
  }

  _startColumnResize(e, th) {
    e.preventDefault();
    e.stopPropagation();
    const table = th.closest('table');
    // Freeze current widths so only the dragged column changes.
    const visible = this._visibleHeaderCells();
    const widths = new Map(visible.map(h => [h, h.offsetWidth]));
    visible.forEach(h => { h.style.width = `${widths.get(h)}px`; });
    table.classList.add('cols-fixed');
    const startX = e.clientX;
    const startW = widths.get(th);
    const onMove = ev => {
      widths.set(th, Math.max(MIN_COL_WIDTH, startW + ev.clientX - startX));
      th.style.width = `${widths.get(th)}px`;
      table.style.width = `${[...widths.values()].reduce((a, b) => a + b, 0)}px`;
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('col-resizing');
      this._colWidths.set(th.dataset.ck, widths.get(th));
      this._saveColumnWidths();
    };
    document.body.classList.add('col-resizing');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    onMove(e);
  }

  _saveColumnWidths() {
    try { localStorage.setItem(COL_WIDTHS_KEY, JSON.stringify(Object.fromEntries(this._colWidths))); } catch {}
  }

  _hideableColumns() {
    return [
      { key: 'role', label: 'Role' },
      { key: 'accepted', label: 'Accepted' },
      { key: 'clonedAt', label: 'Cloned At' },
      { key: 'lastCommitAt', label: 'Last Commit' },
      { key: 'testStatus', label: 'Tests' },
      { key: 'feedbackAt', label: 'Feedback' },
      { key: 'activityFlags', label: 'Flags' },
      ...this._filePoints.map(({ file_path }) => ({ key: fileColKey(file_path), label: file_path.split('/').pop(), title: file_path })),
      ...(this._filePoints.length > 0 ? [{ key: 'totalScore', label: 'Total' }] : []),
    ];
  }

  _renderColumnPicker() {
    const menu = document.getElementById('col-picker-menu');
    if (!menu) return;
    menu.innerHTML = this._hideableColumns().map(({ key, label, title }) =>
      `<label class="col-picker-item"${title ? ` title="${escapeHtml(title)}"` : ''}><input type="checkbox" data-ck="${escapeHtml(key)}"${this._hiddenCols.has(key) ? '' : ' checked'}> ${escapeHtml(label)}</label>`
    ).join('');
    this._applyHiddenColumns();
  }

  _applyHiddenColumns() {
    let style = document.getElementById('hidden-cols-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'hidden-cols-style';
      document.head.appendChild(style);
    }
    style.textContent = [...this._hiddenCols]
      .map(key => `.student-table [data-ck="${CSS.escape(key)}"] { display: none; }`)
      .join('\n');
    const summary = document.querySelector('#col-picker .col-picker-btn');
    if (summary) summary.textContent = this._hiddenCols.size ? `Columns (${this._hiddenCols.size} hidden)` : 'Columns';
  }

  _saveHiddenColumns() {
    try { localStorage.setItem(HIDDEN_COLS_KEY, JSON.stringify([...this._hiddenCols])); } catch {}
  }

  _refreshTableBody() {
    const tbody = document.getElementById('student-tbody');
    if (!tbody) return;

    const q = this._filter;
    let filtered = q
      ? this._rows.filter(r => (r.github_user ?? '').toLowerCase().includes(q))
      : this._rows.slice();

    if (this._selectionMode === 'only') {
      filtered = filtered.filter(r => r.repo && this._selectedRepos.has(r.repo));
    } else if (this._selectionMode === 'hide') {
      filtered = filtered.filter(r => !r.repo || !this._selectedRepos.has(r.repo));
    }

    if (this._testFilter) {
      const tf = this._testFilter;
      if (tf === 'suite') {
        if (this._suiteFilter) {
          if (this._caseFilter) {
            const sn = this._suiteFilter, cn = this._caseFilter;
            filtered = filtered.filter(r =>
              r.testResult && allSuites(r.testResult).some(s =>
                s.name === sn &&
                (s.cases ?? []).some(c => c.name === cn && (c.status === 'failed' || c.status === 'error'))
              )
            );
          } else {
            const sn = this._suiteFilter;
            filtered = filtered.filter(r =>
              r.testResult && allSuites(r.testResult).some(
                s => s.name === sn && (s.failures ?? 0) + (s.errors ?? 0) > 0
              )
            );
          }
        }
      } else if (tf === 'none') {
        filtered = filtered.filter(r => r.testStatus == null);
      } else {
        filtered = filtered.filter(r => r.testStatus === tf);
      }
    }

    filtered.sort((a, b) => {
      const av = a[this._sortCol];
      const bv = b[this._sortCol];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return this._sortDir === 'asc' ? cmp : -cmp;
    });
    this._displayedRows = filtered;

    const totalCols = 9 + this._filePoints.length + (this._filePoints.length > 0 ? 1 : 0);
    if (filtered.length === 0) {
      const msg = this._rows.length === 0 ? 'No students found.' : 'No matching students.';
      tbody.innerHTML = `<tr><td colspan="${totalCols}" class="table-empty">${msg}</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(r => {
      const githubDisplay = r.github_user
        ? `<code>${escapeHtml(r.github_user)}</code>`
        : '<span class="ts-none">-</span>';
      const roleDisplay = r.role ? escapeHtml(r.role) : '<span class="ts-none">-</span>';
      const acceptedDisplay = r.accepted
        ? '<span class="accepted-check">✓</span>'
        : '<span class="ts-none">-</span>';
      const tsDisplay = r.clonedAt ? formatTimestamp(r.clonedAt) : '<span class="ts-none">-</span>';
      const lastCommitDisplay = r.lastCommitAt ? formatTimestamp(r.lastCommitAt) : '<span class="ts-none">-</span>';
      const testDisplay = formatTestResult(r.testResult);
      const feedbackDisplay = (() => {
        if (r.feedbackUnposted) {
          const ts = r.feedbackAt ? formatTimestamp(r.feedbackAt) : 'never';
          return `<span class="feedback-unposted" title="Has unposted comments">&#9679; ${escapeHtml(ts)}</span>`;
        }
        return r.feedbackAt ? formatTimestamp(r.feedbackAt) : '<span class="ts-none">-</span>';
      })();
      const fileScoreCells = this._filePoints.map(({ file_path, total_points, extra_credit }, i) => {
        const score = r[`fileScore_${i}`];
        const hasComments = r.repo && this._commentedFiles.get(r.repo)?.has(file_path);
        const dot = hasComments ? `<span class="has-comments-dot" title="Has comments">&#9679;</span>` : '';
        const href = r.repo && this._courseId && this._assignmentId
          ? `/student/?courseId=${encodeURIComponent(this._courseId)}&assignmentId=${encodeURIComponent(this._assignmentId)}&repo=${encodeURIComponent(r.repo)}&file=${encodeURIComponent(file_path)}`
          : null;
        const ck = escapeHtml(fileColKey(file_path));
        if (score == null) return `<td class="col-file-pts" data-ck="${ck}">${dot || '<span class="ts-none">-</span>'}</td>`;
        // Extra credit starts at 0, so only a non-zero score is worth highlighting.
        const cls = extra_credit
          ? (score > 0 ? 'file-score-ec' : '')
          : score < total_points ? 'file-score-neg' : score > total_points ? 'file-score-pos' : '';
        const scoreDisplay = href ? `<a href="${escapeHtml(href)}" class="file-score-link">${score}</a>` : score;
        return `<td class="col-file-pts${cls ? ` ${cls}` : ''}" data-ck="${ck}">${scoreDisplay}${dot}</td>`;
      }).join('');
      const totalScoreCell = (() => {
        if (this._filePoints.length === 0) return '';
        if (r.totalScore == null) return '<td class="col-total-score" data-ck="totalScore"><span class="ts-none">-</span></td>';
        const max = totalMax(this._filePoints);
        const cls = r.totalScore < max ? 'file-score-neg' : r.totalScore > max ? 'file-score-pos' : '';
        return `<td class="col-total-score${cls ? ` ${cls}` : ''}" data-ck="totalScore">${r.totalScore} / ${max}</td>`;
      })();
      const rowAttrs = r.repo
        ? `class="student-row" data-repo="${escapeHtml(r.repo)}"`
        : `class="student-row-no-repo"`;
      const selectCell = r.repo
        ? `<td class="col-select"><input type="checkbox" class="row-select-cb" data-repo="${escapeHtml(r.repo)}"${this._selectedRepos.has(r.repo) ? ' checked' : ''}></td>`
        : `<td class="col-select"></td>`;
      return `<tr ${rowAttrs}>
        ${selectCell}
        <td class="col-github" data-ck="github">${githubDisplay}</td>
        <td class="col-role" data-ck="role">${roleDisplay}</td>
        <td class="col-accepted" data-ck="accepted">${acceptedDisplay}</td>
        <td class="col-cloned-at" data-ck="clonedAt">${tsDisplay}</td>
        <td class="col-cloned-at" data-ck="lastCommitAt">${lastCommitDisplay}</td>
        <td class="col-tests" data-ck="testStatus">${testDisplay}</td>
        <td class="col-feedback-at" data-ck="feedbackAt">${feedbackDisplay}</td>
        <td class="col-activity-flags" data-ck="activityFlags">${formatActivityFlags(r)}</td>
        ${fileScoreCells}
        ${totalScoreCell}
      </tr>`;
    }).join('');
    this._updateSelectAllCheckbox();
    this._updateSelectionBar();
  }

  _syncToUrl() {
    const p = new URLSearchParams(window.location.search);
    if (this._filter) p.set('filter', this._filter); else p.delete('filter');
    if (this._testFilter) p.set('testFilter', this._testFilter); else p.delete('testFilter');
    if (this._testFilter === 'suite' && this._suiteFilter) p.set('suiteFilter', this._suiteFilter); else p.delete('suiteFilter');
    if (this._testFilter === 'suite' && this._suiteFilter && this._caseFilter) p.set('caseFilter', this._caseFilter); else p.delete('caseFilter');
    if (this._sortCol !== 'clonedAt') p.set('sortCol', this._sortCol); else p.delete('sortCol');
    if (this._sortDir !== 'desc') p.set('sortDir', this._sortDir); else p.delete('sortDir');
    history.replaceState(null, '', `?${p}`);
  }

  _updateSortHeaders() {
    document.querySelectorAll('.student-table th[data-col]').forEach(th => {
      const icon = th.querySelector('.sort-icon');
      if (!icon) return;
      if (th.dataset.col === this._sortCol) {
        icon.textContent = this._sortDir === 'asc' ? '↑' : '↓';
        th.classList.add('sort-active');
      } else {
        icon.textContent = '⇅';
        th.classList.remove('sort-active');
      }
    });
  }
}

function fileColKey(filePath) {
  return `file:${filePath}`;
}

function loadHiddenColumns() {
  try {
    const arr = JSON.parse(localStorage.getItem(HIDDEN_COLS_KEY) ?? '[]');
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

// Keyed per assignment because file-score sort columns are positional (fileScore_0, ...).
function sortStorageKey() {
  const p = new URLSearchParams(window.location.search);
  return `grade.assignment.sort.${p.get('courseId')}.${p.get('id')}`;
}

function loadSort() {
  try {
    const { col, dir } = JSON.parse(localStorage.getItem(sortStorageKey()) ?? '{}');
    return {
      col: typeof col === 'string' ? col : undefined,
      dir: dir === 'asc' || dir === 'desc' ? dir : undefined,
    };
  } catch {
    return {};
  }
}

function saveSort(col, dir) {
  try { localStorage.setItem(sortStorageKey(), JSON.stringify({ col, dir })); } catch {}
}

function loadColumnWidths() {
  try {
    const obj = JSON.parse(localStorage.getItem(COL_WIDTHS_KEY) ?? '{}');
    return new Map(Object.entries(obj ?? {}).filter(([, w]) => Number.isFinite(w) && w >= MIN_COL_WIDTH));
  } catch {
    return new Map();
  }
}

function allSuites(tr) {
  return (tr.packages ?? []).flatMap(p => p.suites ?? []);
}

function totalFailures(tr) {
  return allSuites(tr).reduce((n, s) => n + (s.failures ?? 0), 0);
}

function totalErrors(tr) {
  return allSuites(tr).reduce((n, s) => n + (s.errors ?? 0), 0);
}

function isPassed(tr) {
  return !tr.run_error && totalFailures(tr) === 0 && totalErrors(tr) === 0;
}

const FLAG_LABELS = {
  unexplained_insert: n => `${n} save${n === 1 ? '' : 's'} with code that wasn't typed`,
  blocked_paste: n => `${n} blocked paste${n === 1 ? '' : 's'} from outside`,
  large_paste: () => 'large pastes from inside the workspace',
  fast_typing: () => 'very fast typing',
  low_active_time: () => 'little active time for the code saved',
};

// Adds activityFlags (a sortable count) and its breakdown to a table row.
function withActivity(row, byUser) {
  const entry = byUser && row.github_user ? byUser.get(row.github_user.toLowerCase()) : null;
  if (!entry) return { ...row, activityFlags: null, activityDetail: [] };
  const detail = Object.entries(entry.flags)
    .map(([type, v]) => [type, v === true ? 1 : v || 0])
    .filter(([, n]) => n > 0);
  const count = detail.reduce((n, [type, v]) => n + (type === 'blocked_paste' ? 1 : v), 0);
  return { ...row, activityFlags: count, activityDetail: detail.map(([type, n]) => FLAG_LABELS[type]?.(n) ?? type) };
}

function formatActivityFlags(r) {
  if (r.activityFlags == null) return '<span class="ts-none">-</span>';
  if (r.activityFlags === 0) return '<span class="activity-ok">0</span>';
  return `<span class="activity-flags" title="${escapeHtml(r.activityDetail.join('; '))}">${r.activityFlags}</span>`;
}

function testStatusKey(tr) {
  if (!tr) return null;
  if (tr.run_error) return 'error';
  return isPassed(tr) ? 'passed' : 'failed';
}

function formatTestResult(tr) {
  if (!tr) return '<span class="ts-none">-</span>';
  if (tr.run_error) return `<span class="test-error" title="${escapeHtml(tr.run_error)}">Error</span>`;
  if (isPassed(tr)) return '<span class="test-passed">✓ All passed</span>';
  const failedNames = allSuites(tr)
    .filter(s => (s.failures ?? 0) + (s.errors ?? 0) > 0)
    .map(s => escapeHtml(s.name))
    .join(', ');
  const total = totalFailures(tr) + totalErrors(tr);
  return `<span class="test-failed">✗ ${failedNames || `${total} failed`}</span>`;
}

function formatRole(role) {
  if (!role) return null;
  return role.replace(/Enrollment$/i, '');
}

function formatTimestamp(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr.includes('T') ? isoStr : isoStr + 'Z');
  if (isNaN(d)) return escapeHtml(isoStr);
  return d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
