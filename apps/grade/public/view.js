import { renderUserBadge } from '/user.js';

export class View {
  constructor() {
    this._content = document.getElementById('content');
    this._userBadge = document.getElementById('user-badge');
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  renderLoading() {
    this._content.innerHTML = '<p>Loading...</p>';
  }

  renderError(msg) {
    this._content.innerHTML = `<p class="error-msg">${escapeHtml(msg)}</p>`;
  }

  renderCourseSelect(courses) {
    if (courses.length === 0) {
      this._content.innerHTML = '<p class="empty-msg">No courses found.</p>';
      return;
    }
    // hw lists archived courses last; only admins get them.
    const options = courses.map(c =>
      `<option value="${escapeHtml(String(c.id))}">${escapeHtml(c.name ?? c.github_org)}${c.archived_at ? ' (archived)' : ''}</option>`
    ).join('');
    this._content.innerHTML = `
      <div class="field">
        <label for="course-select">Course</label>
        <select id="course-select">
          <option value="">Select a course...</option>
          ${options}
        </select>
      </div>
    `;
  }

  onCourseChange(handler) {
    this._content.addEventListener('change', e => {
      if (e.target.id === 'course-select') handler(e.target.value || null);
    });
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
