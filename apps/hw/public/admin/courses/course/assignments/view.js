import { renderUserBadge } from '/user.js';

// Mirrors the server: later statuses have student repos attached.
const DELETABLE_STATUSES = new Set(['UNPUBLISHED', 'PREVIEW']);

const STATUS_LABELS = {
  UNPUBLISHED: 'Unpublished',
  PREVIEW: 'Preview',
  PUBLISHED: 'Published',
  LOCKED: 'Locked',
  SOLUTION: 'Solution',
};

const TRANSITIONS = {
  UNPUBLISHED: [{ to: 'PREVIEW', label: 'Preview', dir: 'forward' }],
  PREVIEW: [
    { to: 'UNPUBLISHED', label: 'Unpublish', dir: 'backward' },
    { to: 'PUBLISHED', label: 'Publish', dir: 'forward' },
  ],
  PUBLISHED: [
    { to: 'PREVIEW', label: 'Back to Preview', dir: 'backward' },
    { to: 'LOCKED', label: 'Lock', dir: 'forward' },
  ],
  LOCKED: [
    { to: 'PUBLISHED', label: 'Publish', dir: 'backward' },
    { to: 'SOLUTION', label: 'Release Solution', dir: 'forward' },
  ],
  SOLUTION: [{ to: 'LOCKED', label: 'Retract Solution', dir: 'backward' }],
};

export class AssignmentsView {
  constructor() {
    this._courseHeader = document.getElementById('course-header');
    this._assignmentsContainer = document.getElementById('assignments-container');
    this._userBadge = document.getElementById('user-badge');
    this._backLink = document.getElementById('back-link');
    this._form = document.getElementById('create-assignment-form');
    this._formSection = document.getElementById('form-section');
    this._newAssignmentBtn = document.getElementById('new-assignment-btn');
    this._cancelCreateBtn = document.getElementById('cancel-create-btn');
    this._templateRepoSelect = document.getElementById('template-repo');
    this._repoPrefixInput = document.getElementById('repo-prefix');
    this._submitBtn = document.getElementById('submit-btn');
    this._errorMsg = document.getElementById('error-msg');
    this._pointsNotice = document.getElementById('points-notice');
    this._actionError = document.getElementById('action-error');
    this._sortCol = null;
    this._sortDir = 'asc';
    this._assignments = [];

    this._autoPrefix = ''; // the prefix last filled in from the template name
    this._templateRepoSelect.addEventListener('change', () => this._fillDefaultPrefix());
    this._newAssignmentBtn.addEventListener('click', () => this._showForm());
    this._cancelCreateBtn.addEventListener('click', () => this.hideForm());
  }

  onFormOpen(handler) {
    this._onFormOpenHandler = handler;
  }

  _showForm() {
    this._formSection.classList.remove('hidden');
    this._newAssignmentBtn.classList.add('hidden');
    this._templateRepoSelect.innerHTML = '<option>Loading...</option>';
    this._submitBtn.disabled = true;
    this._onFormOpenHandler?.();
  }

  hideForm() {
    this._formSection.classList.add('hidden');
    this._newAssignmentBtn.classList.remove('hidden');
    this.clearFormError();
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  onDelete(handler) {
    this._assignmentsContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.delete-btn');
      if (!btn) return;
      const id = parseInt(btn.dataset.id, 10);
      handler(id, btn.dataset.name);
    });
  }

  onTransition(handler) {
    this._assignmentsContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.transition-btn');
      if (!btn) return;
      const id = parseInt(btn.dataset.id, 10);
      const status = btn.dataset.status;
      const fromStatus = btn.dataset.from;
      handler(id, status, fromStatus);
    });
  }

  onSubmit(handler) {
    this._form.addEventListener('submit', (e) => {
      e.preventDefault();
      handler({
        template_repo: this._templateRepoSelect.value || null,
        repo_prefix: this._repoPrefixInput.value.trim() || null,
      });
    });
  }

  renderRepoOptions(repos) {
    const none = repos.length === 0;
    this._templateRepoSelect.innerHTML = none
      ? '<option value="">No repos available</option>'
      : repos.map(r => `<option value="${escapeHtml(r.name)}">${escapeHtml(r.name)}</option>`).join('');
    this._submitBtn.disabled = none;
    this._fillDefaultPrefix();
  }

  // Fills the prefix from the chosen template unless the admin typed their own.
  _fillDefaultPrefix() {
    const current = this._repoPrefixInput.value.trim();
    if (current && current !== this._autoPrefix) return;
    this._autoPrefix = defaultRepoPrefix(this._templateRepoSelect.value);
    this._repoPrefixInput.value = this._autoPrefix;
  }

  setLoading(loading) {
    this._submitBtn.disabled = loading;
    this._submitBtn.textContent = loading ? 'Creating...' : 'Create Assignment';
  }

  showFormError(msg) {
    this._errorMsg.textContent = msg;
    this._errorMsg.classList.remove('hidden');
  }

  clearFormError() {
    this._errorMsg.textContent = '';
    this._errorMsg.classList.add('hidden');
  }

  // Errors from row actions (transition, delete). The form's own error slot is
  // hidden unless the create form is open.
  showActionError(msg) {
    this._actionError.textContent = msg;
    this._actionError.classList.remove('hidden');
  }

  clearActionError() {
    this._actionError.textContent = '';
    this._actionError.classList.add('hidden');
  }

  // Students can edit only files that carry points in grade, so until points
  // are assigned the workspace is read-only.
  showPointsNotice({ name, url, status }) {
    const verb = status === 'PUBLISHED' ? 'published' : 'in preview';
    this._pointsNotice.innerHTML = `
      <p><strong>${escapeHtml(name)}</strong> is ${verb} but has no points assigned in grade yet.
      Students can't edit any files in the workspace until you
      <a href="${escapeHtml(url)}" target="_blank" rel="noopener">assign points in grade</a>.</p>
      <button type="button" class="points-notice-dismiss" aria-label="Dismiss">&times;</button>`;
    this._pointsNotice.querySelector('.points-notice-dismiss')
      .addEventListener('click', () => this.hidePointsNotice());
    this._pointsNotice.classList.remove('hidden');
  }

  hidePointsNotice() {
    this._pointsNotice.classList.add('hidden');
    this._pointsNotice.innerHTML = '';
  }

  resetForm() {
    this._repoPrefixInput.value = '';
    this._autoPrefix = '';
  }

  renderCourse(course) {
    document.title = `${course.github_org} - Assignments`;
    this._backLink.href = `/admin/courses/course/?id=${course.id}`;
    this._backLink.textContent = `← ${course.github_org}`;
    this._courseHeader.innerHTML = `
      <h1>${escapeHtml(course.github_org)}</h1>
      ${course.name ? `<p class="course-name">${escapeHtml(course.name)}</p>` : ''}
    `;
  }

  renderAssignments(assignments) {
    this._assignments = assignments;
    this._renderAssignmentsTable();
  }

  _renderAssignmentsTable() {
    const assignments = this._assignments;
    if (assignments.length === 0) {
      this._assignmentsContainer.innerHTML = '<p class="empty">No assignments yet.</p>';
      return;
    }
    const sorted = this._sortAssignments(assignments);
    const cols = [
      { key: 'template_repo', label: 'Template repo' },
      { key: 'repo_prefix', label: 'Repo prefix' },
      { key: 'status', label: 'Status' },
      { key: 'created_at', label: 'Created' },
    ];
    this._assignmentsContainer.innerHTML = `
      <table>
        <thead>
          <tr>
            ${cols.map(c => `<th class="sortable${this._sortCol === c.key ? ' sorted' : ''}" data-col="${escapeHtml(c.key)}">${escapeHtml(c.label)}${this._sortIndicator(c.key)}</th>`).join('')}
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${sorted.map(a => {
            const transitions = TRANSITIONS[a.status] ?? [];
            const transitionBtns = transitions.map(t =>
              `<button class="transition-btn transition-${t.dir}" data-id="${a.id}" data-status="${t.to}" data-from="${a.status}">${t.dir === 'forward' ? `${t.label} →` : `← ${t.label}`}</button>`
            ).join('');
            return `
            <tr>
              <td><a href="/admin/courses/course/assignments/assignment/?id=${a.id}" class="assignment-link">${a.template_repo ? escapeHtml(a.template_repo) : '<span class="none">-</span>'}</a></td>
              <td>${a.repo_prefix ? escapeHtml(a.repo_prefix) : '<span class="none">-</span>'}</td>
              <td><span class="status status-${a.status.toLowerCase()}">${escapeHtml(STATUS_LABELS[a.status] ?? a.status)}</span></td>
              <td class="created-at">${formatDate(a.created_at)}</td>
              <td class="actions">${transitionBtns}${DELETABLE_STATUSES.has(a.status) ? `<button class="delete-btn" data-id="${a.id}" data-name="${escapeHtml(a.template_repo ?? 'this assignment')}">Delete</button>` : ''}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;
    this._assignmentsContainer.querySelector('thead').addEventListener('click', e => {
      const th = e.target.closest('th[data-col]');
      if (!th) return;
      const col = th.dataset.col;
      if (this._sortCol === col) {
        this._sortDir = this._sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        this._sortCol = col;
        this._sortDir = 'asc';
      }
      this._renderAssignmentsTable();
    });
  }

  _sortAssignments(assignments) {
    if (!this._sortCol) return assignments;
    const col = this._sortCol;
    const dir = this._sortDir === 'asc' ? 1 : -1;
    return [...assignments].sort((a, b) => {
      const av = (a[col] ?? '').toString().toLowerCase();
      const bv = (b[col] ?? '').toString().toLowerCase();
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return 0;
    });
  }

  _sortIndicator(col) {
    if (this._sortCol !== col) return '';
    return this._sortDir === 'asc' ? ' ▲' : ' ▼';
  }

  showPageError(msg) {
    this._courseHeader.innerHTML = `<p style="color:#c00">${escapeHtml(msg)}</p>`;
  }
}

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 'hw1-template' -> 'hw1': whatever comes before '-template'; '' without it.
export function defaultRepoPrefix(templateRepo) {
  const i = (templateRepo ?? '').toLowerCase().indexOf('-template');
  return i > 0 ? templateRepo.slice(0, i) : '';
}
