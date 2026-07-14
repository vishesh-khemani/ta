import { renderUserBadge } from '/user.js';

const ROLE_LABELS = {
  StudentEnrollment: 'students',
  TeacherEnrollment: 'teachers',
  TaEnrollment: 'TAs',
  ObserverEnrollment: 'observers',
  DesignerEnrollment: 'designers',
};
const ROLE_ORDER = ['TeacherEnrollment', 'TaEnrollment', 'StudentEnrollment', 'DesignerEnrollment', 'ObserverEnrollment'];

function formatRoleCounts(people_by_role) {
  const parts = ROLE_ORDER
    .filter(r => people_by_role[r])
    .map(r => `${people_by_role[r]} ${ROLE_LABELS[r]}`);
  const unknown = Object.entries(people_by_role)
    .filter(([r]) => !ROLE_ORDER.includes(r))
    .map(([r, n]) => `${n} ${r}`);
  return [...parts, ...unknown].join(' · ');
}

export class CourseView {
  constructor() {
    this._form = document.getElementById('create-course-form');
    this._formSection = document.getElementById('form-section');
    this._newCourseBtn = document.getElementById('new-course-btn');
    this._cancelCreateBtn = document.getElementById('cancel-create-btn');
    this._githubOrgInput = document.getElementById('github-org');
    this._canvasCourseIdInput = document.getElementById('canvas-course-id');
    this._submitBtn = document.getElementById('submit-btn');
    this._errorMsg = document.getElementById('error-msg');
    this._coursesList = document.getElementById('courses-list');
    this._userBadge = document.getElementById('user-badge');

    this._newCourseBtn.addEventListener('click', () => this._showForm());
    this._cancelCreateBtn.addEventListener('click', () => this.hideForm());
  }

  _showForm() {
    this._formSection.classList.remove('hidden');
    this._newCourseBtn.classList.add('hidden');
    this._githubOrgInput.focus();
  }

  hideForm() {
    this._formSection.classList.add('hidden');
    this._newCourseBtn.classList.remove('hidden');
    this.clearError();
    this.resetForm();
  }

  onSubmit(handler) {
    this._form.addEventListener('submit', (e) => {
      e.preventDefault();
      const collaboratorsRaw = document.getElementById('collaborators').value.trim();
      handler({
        github_org: this._githubOrgInput.value.trim(),
        canvas_course_id: this._canvasCourseIdInput.value.trim() || null,
        solution_github_user: document.getElementById('solution-github-user').value.trim() || null,
        collaborators: collaboratorsRaw ? collaboratorsRaw.split(',').map(s => s.trim()).filter(Boolean) : [],
      });
    });
  }

  onEditSave(handler) {
    this._coursesList.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const card = btn.closest('.course-card');
      if (!card) return;
      const id = parseInt(card.dataset.id, 10);

      if (btn.classList.contains('edit-btn')) {
        card.querySelector('.settings-display').classList.add('hidden');
        card.querySelector('.settings-edit').classList.remove('hidden');
        card.querySelector('.canvas-id-input').focus();
      } else if (btn.classList.contains('cancel-btn')) {
        card.querySelector('.settings-edit').classList.add('hidden');
        card.querySelector('.settings-display').classList.remove('hidden');
      } else if (btn.classList.contains('save-btn')) {
        const canvas_course_id = card.querySelector('.canvas-id-input').value.trim() || null;
        const solution_github_user = card.querySelector('.solution-github-user-input').value.trim() || null;
        const collabRaw = card.querySelector('.collaborators-input').value.trim();
        const collaborators = collabRaw ? collabRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
        handler({ id, canvas_course_id, solution_github_user, collaborators });
      }
    });
  }

  onDelete(handler) {
    this._coursesList.addEventListener('click', (e) => {
      const btn = e.target.closest('.delete-btn');
      if (!btn) return;
      const card = btn.closest('.course-card');
      if (!card) return;
      const id = parseInt(card.dataset.id, 10);
      const name = card.dataset.githubOrg;
      if (!window.confirm(`Delete course "${name}"? This removes all its people, assignments, and settings. This cannot be undone.`)) return;
      handler(id);
    });
  }

  setLoading(loading) {
    this._submitBtn.disabled = loading;
    this._submitBtn.textContent = loading ? 'Creating...' : 'Create Course';
  }

  showError(msg) {
    this._errorMsg.textContent = msg;
    this._errorMsg.classList.remove('hidden');
  }

  clearError() {
    this._errorMsg.textContent = '';
    this._errorMsg.classList.add('hidden');
  }

  resetForm() {
    this._form.reset();
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  renderCourses(courses) {
    if (courses.length === 0) {
      this._coursesList.innerHTML = '<p class="empty">No courses yet.</p>';
      return;
    }
    this._coursesList.innerHTML = courses.map(c => {
      const roleCounts = formatRoleCounts(c.people_by_role ?? {});
      const collaborators = c.collaborators ?? [];
      const settingsParts = [];
      settingsParts.push(c.canvas_course_id
        ? `<span class="canvas-id">Canvas: ${escapeHtml(c.canvas_course_id)}</span>`
        : `<span class="canvas-id no-canvas-id">No Canvas ID</span>`);
      if (c.solution_github_user) settingsParts.push(`<span class="setting-item">Solution user: ${escapeHtml(c.solution_github_user)}</span>`);
      if (collaborators.length > 0) settingsParts.push(`<span class="setting-item">Collaborators: ${escapeHtml(collaborators.join(', '))}</span>`);
      return `
        <div class="course-card" data-id="${c.id}" data-github-org="${escapeHtml(c.github_org)}">
          <div class="course-card-top">
            <strong>${escapeHtml(c.github_org)}</strong>
            <a href="/admin/courses/course/?id=${c.id}" class="people-link">People</a>
            <a href="/admin/courses/course/assignments/?id=${c.id}" class="people-link">Assignments</a>
          </div>
          ${c.name ? `<span class="course-name">${escapeHtml(c.name)}</span>` : ''}
          <div class="settings-display">
            ${settingsParts.join(' · ')}
            <button class="edit-btn">Edit</button>
            <button class="delete-btn">Delete</button>
          </div>
          <div class="settings-edit hidden">
            <div class="settings-field"><label class="settings-label">Canvas ID</label><input type="text" class="canvas-id-input" value="${escapeHtml(c.canvas_course_id ?? '')}" placeholder="Canvas course ID"></div>
            <div class="settings-field"><label class="settings-label">Solution GitHub user</label><input type="text" class="solution-github-user-input" value="${escapeHtml(c.solution_github_user ?? '')}" placeholder="github-username"></div>
            <div class="settings-field"><label class="settings-label">Collaborators</label><input type="text" class="collaborators-input" value="${escapeHtml(collaborators.join(', '))}" placeholder="user1, user2"></div>
            <div class="edit-row">
              <button class="save-btn">Save</button>
              <button class="cancel-btn">Cancel</button>
            </div>
          </div>
          ${roleCounts ? `<span class="role-counts">${roleCounts}</span>` : ''}
          <small class="created-at">${c.created_at}</small>
        </div>
      `;
    }).join('');
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
