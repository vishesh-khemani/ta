import { renderUserBadge } from '/user.js';

const VISIBLE_STATUSES = new Set(['PREVIEW', 'PUBLISHED', 'LOCKED', 'SOLUTION']);

const STATUS_LABELS = {
  PREVIEW: 'Preview',
  PUBLISHED: 'Published',
  LOCKED: 'Locked',
  SOLUTION: 'Solution',
};

export class CourseView {
  constructor() {
    this._content = document.getElementById('content');
    this._userBadge = document.getElementById('user-badge');
    this._pageTitle = document.getElementById('page-title');
    this._assignments = [];
    this._onAssignmentClick = null;

    this._content.addEventListener('click', e => {
      const row = e.target.closest('tr[data-id]');
      if (!row || !this._onAssignmentClick) return;
      const assignment = this._assignments.find(a => String(a.id) === row.dataset.id);
      if (assignment) this._onAssignmentClick(assignment);
    });
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  setTitle(course) {
    const title = course.name ?? course.github_org;
    document.title = `${title} - Assignments`;
    this._pageTitle.textContent = title;
  }

  renderLoading() {
    this._content.innerHTML = '<p>Loading...</p>';
  }

  renderError(msg) {
    this._content.innerHTML = `<p class="error-msg">${escapeHtml(msg)}</p>`;
  }

  renderAssignments(assignments) {
    const visible = assignments.filter(a => VISIBLE_STATUSES.has(a.status));
    this._assignments = visible;
    if (visible.length === 0) {
      this._content.innerHTML = '<p class="empty-msg">No published or preview assignments.</p>';
      return;
    }
    const rows = visible.map(a => `
      <tr data-id="${a.id}" class="assignment-row">
        <td>${a.template_repo ? escapeHtml(a.template_repo) : '<span class="none">-</span>'}</td>
        <td>${a.repo_prefix ? escapeHtml(a.repo_prefix) : '<span class="none">-</span>'}</td>
        <td><span class="status status-${a.status.toLowerCase()}">${escapeHtml(STATUS_LABELS[a.status] ?? a.status)}</span></td>
      </tr>`).join('');
    this._content.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>Template repo</th>
            <th>Repo prefix</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  onAssignmentClick(handler) {
    this._onAssignmentClick = handler;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
