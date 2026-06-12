import { renderUserBadge } from '/user.js';

const ROLE_LABELS = {
  StudentEnrollment: 'Student',
  TeacherEnrollment: 'Teacher',
  TaEnrollment: 'TA',
  ObserverEnrollment: 'Observer',
  DesignerEnrollment: 'Designer',
  Lurker: 'Lurker',
};

const ROLE_OPTIONS = [
  { value: 'StudentEnrollment', label: 'Student' },
  { value: 'TeacherEnrollment', label: 'Teacher' },
  { value: 'TaEnrollment', label: 'TA' },
  { value: 'ObserverEnrollment', label: 'Observer' },
  { value: 'DesignerEnrollment', label: 'Designer' },
  { value: 'Lurker', label: 'Lurker' },
];

export class CourseDetailView {
  constructor() {
    this._courseHeader = document.getElementById('course-header');
    this._peopleContainer = document.getElementById('people-container');
    this._addPersonForm = document.getElementById('add-person-form');
    this._peopleActions = document.getElementById('people-actions');
    this._refreshSummary = document.getElementById('refresh-summary');
    this._usernameBadge = document.getElementById('username-badge');
    this._sortCol = null;
    this._sortDir = 'asc';
    this._people = [];
  }

  showUser(user) {
    renderUserBadge(this._usernameBadge, user);
  }

  renderCourse(course) {
    document.title = course.github_org;
    this._courseHeader.innerHTML = `
      <h1>${escapeHtml(course.github_org)}</h1>
      ${course.name ? `<p class="canvas-name">${escapeHtml(course.name)}</p>` : ''}
      ${course.canvas_course_id ? `<p class="canvas-id">Canvas ID: ${escapeHtml(course.canvas_course_id)}</p>` : ''}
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
      { key: 'name', label: 'Name' },
      { key: 'canvas_user_id', label: 'Canvas ID' },
      { key: 'sis_id', label: 'SIS ID' },
      { key: 'role', label: 'Role' },
      { key: 'github_user', label: 'GitHub' },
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
            <tr data-person-id="${escapeHtml(String(p.id))}" data-github-user="${escapeHtml(p.github_user ?? '')}">
              <td>${escapeHtml(p.name ?? '')}</td>
              <td>${escapeHtml(p.canvas_user_id ?? '')}</td>
              <td>${escapeHtml(p.sis_id ?? '')}</td>
              <td>${p.role ? `<span class="role-badge role-${escapeHtml(p.role)}">${escapeHtml(ROLE_LABELS[p.role] ?? p.role)}</span>` : ''}</td>
              <td>${p.github_user
                ? `${escapeHtml(p.github_user)} <button class="unlink-btn" data-canvas-user-id="${escapeHtml(p.canvas_user_id)}">Unlink</button>`
                : '<span class="none">-</span>'}</td>
              <td class="row-actions">
                <button class="edit-btn" data-person-id="${escapeHtml(String(p.id))}">Edit</button>
                ${p.role === 'Lurker' ? `<button class="remove-btn" data-person-id="${escapeHtml(String(p.id))}">Remove</button>` : ''}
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

  showRefreshButton(handler) {
    const btn = document.createElement('button');
    btn.className = 'refresh-btn';
    btn.textContent = 'Refresh from Canvas';
    this._peopleActions.appendChild(btn);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Refreshing...';
      this._refreshSummary.textContent = '';
      try {
        await handler();
      } finally {
        btn.disabled = false;
        btn.textContent = 'Refresh from Canvas';
      }
    });
  }

  showRefreshSummary(changes) {
    const { added, updated, removed } = changes;
    const parts = [];
    if (added.length) parts.push(`${added.length} added`);
    if (updated.length) parts.push(`${updated.length} updated`);
    if (removed.length) parts.push(`${removed.length} removed`);
    this._refreshSummary.textContent = parts.length ? parts.join(' · ') : 'Up to date';
  }

  renderAddForm() {
    this._addPersonForm.innerHTML = `
      <form id="add-person-inner-form" class="add-person-form">
        <h3>Add Lurker</h3>
        <div class="form-row">
          <input type="text" id="add-name" placeholder="Name" required />
          <input type="text" id="add-github-user" placeholder="GitHub username (optional)" />
          <button type="submit" class="action-btn">Add</button>
        </div>
        <p id="add-error" class="form-error"></p>
      </form>
    `;
  }

  onUnlink(handler) {
    this._peopleContainer.addEventListener('click', e => {
      const btn = e.target.closest('.unlink-btn');
      if (!btn) return;
      handler(btn.dataset.canvasUserId);
    });
  }

  onEdit(handler) {
    this._peopleContainer.addEventListener('click', e => {
      const btn = e.target.closest('.edit-btn');
      if (!btn) return;
      const row = btn.closest('tr');
      if (!row || row.classList.contains('editing')) return;
      row.classList.add('editing');

      const personId = btn.dataset.personId;
      const cells = row.querySelectorAll('td');
      const githubCell = cells[4];
      const actionsCell = cells[5];

      const originalGithubHtml = githubCell.innerHTML;
      const originalActionsHtml = actionsCell.innerHTML;

      const currentGithubUser = row.dataset.githubUser ?? '';

      githubCell.innerHTML = `<input type="text" class="inline-input" value="${escapeHtml(currentGithubUser)}" placeholder="GitHub username" />`;
      actionsCell.innerHTML = `
        <button class="save-btn action-btn">Save</button>
        <button class="cancel-btn">Cancel</button>
      `;

      actionsCell.querySelector('.save-btn').addEventListener('click', async () => {
        const github_user = githubCell.querySelector('input').value.trim() || null;
        await handler(personId, { github_user });
      });

      actionsCell.querySelector('.cancel-btn').addEventListener('click', () => {
        githubCell.innerHTML = originalGithubHtml;
        actionsCell.innerHTML = originalActionsHtml;
        row.classList.remove('editing');
      });
    });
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
      const name = document.getElementById('add-name').value.trim();
      const github_user = document.getElementById('add-github-user').value.trim() || null;
      const errorEl = document.getElementById('add-error');
      errorEl.textContent = '';
      try {
        await handler({ name, role: 'Lurker', github_user });
        document.getElementById('add-name').value = '';
        document.getElementById('add-github-user').value = '';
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
