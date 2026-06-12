import { renderUserBadge } from '/user.js';

export class ClaimView {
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

  renderClaimed({ name, course_name, github_org }) {
    const label = course_name ? `${escapeHtml(course_name)} (${escapeHtml(github_org)})` : escapeHtml(github_org);
    this._content.innerHTML = `
      <div class="claimed-box">
        <p>You are identified as <strong>${escapeHtml(name)}</strong> in ${label}.</p>
      </div>
    `;
  }

  renderCourseForm(courses) {
    const options = courses.map(c =>
      `<option value="${escapeHtml(String(c.id))}">${escapeHtml(c.name ?? c.github_org)}</option>`
    ).join('');
    this._content.innerHTML = `
      <form id="claim-form">
        <div class="field">
          <label for="course-select">Course</label>
          <select id="course-select" name="course_id">
            <option value="">Select a course...</option>
            ${options}
          </select>
        </div>
      </form>
    `;
  }

  renderClaimForm(courses, selectedCourseId, students) {
    const courseOptions = courses.map(c =>
      `<option value="${escapeHtml(String(c.id))}" ${String(c.id) === String(selectedCourseId) ? 'selected' : ''}>${escapeHtml(c.name ?? c.github_org)}</option>`
    ).join('');

    let nameSection;
    if (students.length === 0) {
      nameSection = '<p class="empty">No unclaimed students in this course.</p>';
    } else {
      const studentOptions = students.map(s =>
        `<option value="${escapeHtml(s.canvas_user_id)}">${escapeHtml(s.name ?? s.canvas_user_id)}</option>`
      ).join('');
      nameSection = `
        <div class="field">
          <label for="student-select">Your name</label>
          <select id="student-select" name="canvas_user_id">
            <option value="">Select your name...</option>
            ${studentOptions}
          </select>
        </div>
        <button type="submit" id="claim-submit-btn">Confirm</button>
        <p id="claim-error" class="error-msg hidden"></p>
      `;
    }

    this._content.innerHTML = `
      <form id="claim-form">
        <div class="field">
          <label for="course-select">Course</label>
          <select id="course-select" name="course_id">
            <option value="">Select a course...</option>
            ${courseOptions}
          </select>
        </div>
        ${nameSection}
      </form>
    `;
  }

  setSubmitLoading(loading) {
    const btn = this._content.querySelector('#claim-submit-btn');
    if (btn) btn.disabled = loading;
  }

  showError(msg) {
    const el = this._content.querySelector('#claim-error');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  clearError() {
    const el = this._content.querySelector('#claim-error');
    if (el) {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  onCourseChange(handler) {
    this._content.addEventListener('change', e => {
      if (e.target.id === 'course-select') handler(e.target.value || null);
    });
  }

  onSubmit(handler) {
    this._content.addEventListener('submit', e => {
      e.preventDefault();
      const select = this._content.querySelector('#student-select');
      if (!select || !select.value) return;
      handler(select.value);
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
