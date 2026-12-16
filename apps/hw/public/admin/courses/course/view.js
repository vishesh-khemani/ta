import { renderUserBadge } from '/user.js';
import { parseRoster } from './rosterParse.js';

const ROLE_OPTIONS = ['Student', 'TA', 'Teacher', 'Observer', 'Lurker'];
const DEFAULT_ROLE = 'Student';

const ORG_MEMBERSHIP_MESSAGES = {
  active: 'Already a member of the GitHub org: homework repos need no invitation.',
  pending: 'Invited to the GitHub org: once they accept, homework repos need no invitation.',
};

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
      <p class="course-links"><a href="/admin/courses/course/assignments/?id=${encodeURIComponent(course.id)}">Assignments</a> · <a href="/admin/courses/course/grades/?id=${encodeURIComponent(course.id)}">Grades</a></p>
    `;
  }

  // Students get one org invite per course only when the org's base
  // repository permission is 'none'; otherwise each homework sends its own.
  renderOrgPolicy(org, policy) {
    if (!policy || policy.ok) return;
    const reason = policy.error
      ? `Couldn't read the org's settings (${escapeHtml(policy.error)}).`
      : `The org's base repository permission is '${escapeHtml(policy.baseRepoPermission ?? 'unknown')}'.`;
    const warning = document.createElement('div');
    warning.className = 'org-policy-warning';
    warning.innerHTML = `${reason} Set it to <strong>No permission</strong> (and turn off repository creation for members) in
      <a href="https://github.com/organizations/${encodeURIComponent(org)}/settings/member_privileges" target="_blank" rel="noopener">the org's member privileges</a>
      so students accept one invitation per course. Until then, each homework sends its own invitation.`;
    this._courseHeader.appendChild(warning);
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
        <p id="add-status" class="form-status"></p>
      </form>
      <details class="bulk-add" id="bulk-add">
        <summary>Add many people</summary>
        <p class="bulk-help">One person per line, or several usernames on a line. Add a role on a line
          (<code>alice, TA</code>) to override the default. <code>@names</code>, GitHub profile links and
          a header row are fine, so you can paste a spreadsheet column. Anyone already enrolled just gets the new role.</p>
        <textarea id="bulk-text" rows="8" spellcheck="false" placeholder="alice&#10;bob&#10;carol, TA" aria-label="GitHub usernames, one per line"></textarea>
        <div class="form-row">
          <label class="bulk-role">Default role
            <select id="bulk-role">
              <option value="">No role</option>
              ${ROLE_OPTIONS.map(r => `<option value="${escapeHtml(r)}"${r === DEFAULT_ROLE ? ' selected' : ''}>${escapeHtml(r)}</option>`).join('')}
            </select>
          </label>
          <button type="button" id="bulk-submit" class="action-btn" disabled>Add people</button>
          <span id="bulk-preview" class="bulk-preview"></span>
        </div>
        <ul id="bulk-problems" class="bulk-problems"></ul>
        <p id="bulk-error" class="form-error"></p>
        <div id="bulk-results"></div>
      </details>
    `;
  }

  // handler(people) -> results from the bulk endpoint. Parses as the admin
  // types, so problems show before anything is sent.
  onBulkAdd(handler) {
    const text = document.getElementById('bulk-text');
    const role = document.getElementById('bulk-role');
    const submit = document.getElementById('bulk-submit');
    const preview = document.getElementById('bulk-preview');
    const problemsEl = document.getElementById('bulk-problems');
    const errorEl = document.getElementById('bulk-error');
    const resultsEl = document.getElementById('bulk-results');
    let parsed = { people: [], problems: [] };

    const update = () => {
      parsed = parseRoster(text.value, { roles: ROLE_OPTIONS, defaultRole: role.value || null });
      const n = parsed.people.length;
      submit.disabled = n === 0;
      submit.textContent = n ? `Add ${n} ${n === 1 ? 'person' : 'people'}` : 'Add people';
      preview.textContent = parsed.problems.length
        ? `${parsed.problems.length} line${parsed.problems.length === 1 ? '' : 's'} to fix (skipped if you add now)` : '';
      problemsEl.innerHTML = parsed.problems.map(p =>
        `<li>Line ${p.line}: <code>${escapeHtml(p.text)}</code> — ${escapeHtml(p.error)}</li>`).join('');
    };
    text.addEventListener('input', update);
    role.addEventListener('change', update);

    submit.addEventListener('click', async () => {
      if (parsed.people.length === 0) return;
      errorEl.textContent = '';
      resultsEl.innerHTML = '';
      submit.disabled = true;
      submit.textContent = `Adding ${parsed.people.length}…`;
      try {
        const results = await handler(parsed.people);
        resultsEl.innerHTML = renderBulkResults(results);
        // Keep only what still needs fixing in the box.
        const failed = new Set(results.filter(r => r.status === 'invalid').map(r => r.github_user));
        text.value = parsed.problems.map(p => p.text).concat([...failed]).join('\n');
      } catch (err) {
        errorEl.textContent = err.message;
      }
      update();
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
      const github_user = document.getElementById('add-github-user').value.trim();
      const role = document.getElementById('add-role').value || null;
      const errorEl = document.getElementById('add-error');
      const statusEl = document.getElementById('add-status');
      errorEl.textContent = '';
      statusEl.textContent = '';
      try {
        const { orgMembership } = (await handler({ github_user, role })) ?? {};
        statusEl.textContent = ORG_MEMBERSHIP_MESSAGES[orgMembership] ?? '';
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

const BULK_STATUS = {
  added: 'Added',
  updated: 'Role updated',
  unchanged: 'Already enrolled',
  duplicate: 'Listed twice',
  invalid: 'Not added',
};

const ORG_STATUS = {
  active: 'In the org',
  pending: 'Invited to the org',
  skipped: 'Not invited',
};

function renderBulkResults(results) {
  const counts = {};
  for (const r of results) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const summary = Object.keys(BULK_STATUS).filter(s => counts[s])
    .map(s => `${BULK_STATUS[s]}: ${counts[s]}`).join(' · ');
  // A student who wasn't invited will get one repo invitation per assignment.
  const notInvited = results.filter(r => r.orgMembership === 'skipped' && (!r.role || r.role.toLowerCase() === 'student')).length;
  return `<p class="bulk-summary">${escapeHtml(summary)}</p>
    ${notInvited ? `<p class="bulk-note">${notInvited} student${notInvited === 1 ? ' wasn\'t' : 's weren\'t'} invited to the GitHub org (see the server log for <code>[org]</code> errors, or the org settings warning above). They'll get a repo invitation per assignment instead.</p>` : ''}
    <table class="bulk-results">
      <thead><tr><th>GitHub</th><th>Role</th><th>Result</th><th>GitHub org</th></tr></thead>
      <tbody>${results.map(r => `<tr class="bulk-${escapeHtml(r.status)}">
        <td>${escapeHtml(r.github_user)}</td>
        <td>${escapeHtml(r.role ?? '')}</td>
        <td>${escapeHtml(BULK_STATUS[r.status] ?? r.status)}${r.error ? ` — ${escapeHtml(r.error)}` : ''}</td>
        <td>${r.orgMembership && (r.orgMembership !== 'skipped' || !r.role || r.role.toLowerCase() === 'student') ? escapeHtml(ORG_STATUS[r.orgMembership] ?? r.orgMembership) : ''}</td>
      </tr>`).join('')}</tbody>
    </table>`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
