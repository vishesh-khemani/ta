import { renderUserBadge } from '/user.js';

const ROLE_OPTIONS = ['Student', 'TA', 'Teacher', 'Observer', 'Lurker'];
const DEFAULT_ROLE = 'Student';

export class CourseDetailView {
  constructor() {
    this._courseHeader = document.getElementById('course-header');
    this._peopleContainer = document.getElementById('people-container');
    this._addPersonForm = document.getElementById('add-person-form');
    this._userBadge = document.getElementById('user-badge');
    this._sortCol = null;
    this._sortDir = 'asc';
    this._people = [];
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  renderCourse(course) {
    document.title = course.github_org;
    this._courseHeader.innerHTML = `
      <h1>${escapeHtml(course.github_org)}</h1>
      ${course.name ? `<p class="course-name">${escapeHtml(course.name)}</p>` : ''}
    `;
  }

  renderPeople(people) {
    this._people = people;
    this._renderPeopleTable();
  }

  _renderPeopleTable() {
    const people = this._people;
    if (people.length === 0) {
      this._peopleContainer.innerHTML = '<p class="empty">No people in this course.</p>';
      return;
    }
    const sorted = this._sortPeople(people);
    const cols = [
      { key: 'github_user', label: 'GitHub' },
      { key: 'role', label: 'Role' },
    ];
    this._peopleContainer.innerHTML = `
      <table>
        <thead>
          <tr>
            ${cols.map(c => `<th class="sortable${this._sortCol === c.key ? ' sorted' : ''}" data-col="${escapeHtml(c.key)}">${escapeHtml(c.label)}${this._sortIndicator(c.key)}</th>`).join('')}
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${sorted.map(p => `
            <tr data-person-id="${escapeHtml(String(p.id))}">
              <td>${escapeHtml(p.github_user)}</td>
              <td>${p.role ? `<span class="role-badge role-${escapeHtml(p.role)}">${escapeHtml(p.role)}</span>` : ''}</td>
              <td class="row-actions">
                <button class="remove-btn" data-person-id="${escapeHtml(String(p.id))}">Remove</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    this._peopleContainer.querySelector('thead').addEventListener('click', e => {
      const th = e.target.closest('th[data-col]');
      if (!th) return;
      const col = th.dataset.col;
      if (this._sortCol === col) {
        this._sortDir = this._sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        this._sortCol = col;
        this._sortDir = 'asc';
      }
      this._renderPeopleTable();
    });
  }

  _sortPeople(people) {
    if (!this._sortCol) return people;
    const col = this._sortCol;
    const dir = this._sortDir === 'asc' ? 1 : -1;
    return [...people].sort((a, b) => {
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

  renderAddForm() {
    this._addPersonForm.innerHTML = `
      <form id="add-person-inner-form" class="add-person-form">
        <h3>Add person</h3>
        <div class="form-row">
          <input type="text" id="add-github-user" placeholder="GitHub username" required />
          <select id="add-role">
            <option value="">No role</option>
            ${ROLE_OPTIONS.map(r => `<option value="${escapeHtml(r)}"${r === DEFAULT_ROLE ? ' selected' : ''}>${escapeHtml(r)}</option>`).join('')}
          </select>
          <button type="submit" class="action-btn">Add</button>
        </div>
        <p id="add-error" class="form-error"></p>
      </form>
    `;
  }

  onRemove(handler) {
    this._peopleContainer.addEventListener('click', e => {
      const btn = e.target.closest('.remove-btn');
      if (!btn) return;
      handler(btn.dataset.personId);
    });
  }

  onAdd(handler) {
    this._addPersonForm.addEventListener('submit', async e => {
      e.preventDefault();
      const github_user = document.getElementById('add-github-user').value.trim();
      const role = document.getElementById('add-role').value || null;
      const errorEl = document.getElementById('add-error');
      errorEl.textContent = '';
      try {
        await handler({ github_user, role });
        document.getElementById('add-github-user').value = '';
        document.getElementById('add-role').value = DEFAULT_ROLE;
      } catch (err) {
        errorEl.textContent = err.message;
      }
    });
  }

  showError(msg) {
    this._courseHeader.innerHTML = `<p style="color:#c00">${escapeHtml(msg)}</p>`;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
