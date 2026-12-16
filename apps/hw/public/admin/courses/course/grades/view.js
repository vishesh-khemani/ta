import { renderUserBadge } from '/user.js';
import { gpaFor, validThresholds } from './gpa.js';
import { parseCanvasCourseId } from './canvasCourseId.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPercent(value) {
  return value == null ? '–' : `${value.toFixed(1)}%`;
}

function formatGpa(value) {
  return value == null ? '–' : value.toFixed(1);
}

function parseThreshold(text) {
  const trimmed = String(text ?? '').trim().replace(/%$/, '');
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

function csvCell(value) {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export class GradesView {
  constructor() {
    this._userBadge = document.getElementById('user-badge');
    this._backLink = document.getElementById('back-link');
    this._courseHeader = document.getElementById('course-header');
    this._settingsForm = document.getElementById('settings-form');
    this._canvasInput = document.getElementById('canvas-course-input');
    this._t2Input = document.getElementById('gpa-2-input');
    this._t4Input = document.getElementById('gpa-4-input');
    this._settingsStatus = document.getElementById('settings-status');
    this._status = document.getElementById('grades-status');
    this._toolbar = document.getElementById('grades-toolbar');
    this._table = document.getElementById('grades-table');
    this._data = null;
    this.settings = null;
    this._sortCol = 'name';
    this._sortDir = 'asc';

    this._table.addEventListener('click', (e) => {
      const th = e.target.closest('th.sortable');
      if (th) this._sortBy(th.dataset.col);
    });
    this._toolbar.addEventListener('click', (e) => {
      if (e.target.closest('#csv-btn')) this._downloadCsv();
    });
    this._t2Input.addEventListener('input', () => this._thresholdsChanged());
    this._t4Input.addEventListener('input', () => this._thresholdsChanged());
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  renderCourse(course) {
    document.title = `Grades · ${course.github_org}`;
    this._backLink.href = `/admin/courses/course/?id=${encodeURIComponent(course.id)}`;
    this._courseHeader.innerHTML = `
      <h1>Grades</h1>
      <p class="course-name">${escapeHtml(course.github_org)}${course.name ? ` · ${escapeHtml(course.name)}` : ''}</p>
    `;
  }

  showError(message) {
    this._status.innerHTML = `<p class="error-box">${escapeHtml(message)}</p>`;
  }

  showLoading(refresh) {
    this._status.innerHTML = `<p class="muted">${refresh ? 'Refreshing from Canvas…' : 'Loading grades from Canvas…'}</p>`;
  }

  onSaveSettings(handler) {
    this._settingsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const canvasCourseId = parseCanvasCourseId(this._canvasInput.value);
      const t2 = parseThreshold(this._t2Input.value);
      const t4 = parseThreshold(this._t4Input.value);
      if (canvasCourseId === undefined) return this._settingsMessage('Enter a Canvas course id or a link to the course.', true);
      if (t2 === undefined || t4 === undefined) return this._settingsMessage('Thresholds must be numbers.', true);
      if ((t2 == null) !== (t4 == null)) return this._settingsMessage('Set both thresholds, or neither.', true);
      if (t2 != null && !validThresholds(t2, t4)) return this._settingsMessage('The 4.0 threshold must be above the 2.0 threshold.', true);
      const settings = { canvas_course_id: canvasCourseId, gpa_threshold_2: t2, gpa_threshold_4: t4 };
      const button = this._settingsForm.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        await handler(settings);
        this.settings = { ...this.settings, gpa_threshold_2: t2, gpa_threshold_4: t4 };
        this._canvasInput.value = canvasCourseId ?? '';
        this._settingsMessage('Saved.');
        this._thresholdsChanged();
      } catch (err) {
        this._settingsMessage(err.message, true);
      } finally {
        button.disabled = false;
      }
    });
  }

  onRefresh(handler) {
    this._toolbar.addEventListener('click', (e) => {
      if (e.target.closest('#refresh-btn')) handler();
    });
  }

  renderGrades(data) {
    this._data = data;
    if (!this.settings) {
      // Fill the form once, so a reload doesn't wipe edits.
      this.settings = data.settings;
      this._canvasInput.value = data.settings.canvas_course_id ?? '';
      this._t2Input.value = data.settings.gpa_threshold_2 ?? '';
      this._t4Input.value = data.settings.gpa_threshold_4 ?? '';
    }
    this._toolbar.innerHTML = '';
    this._table.innerHTML = '';

    if (!data.canvasConfigured) {
      this._status.innerHTML = `<p class="error-box">Canvas isn't set up on this server. Add <code>CANVAS_URL</code> (e.g. https://canvas.example.edu) and <code>CANVAS_TOKEN</code> (an access token from a teacher's Canvas account settings) to hw's environment, then restart hw.</p>`;
      return;
    }
    if (!data.settings.canvas_course_id) {
      this._status.innerHTML = '<p class="muted">Enter this course\'s Canvas course id above (or paste a link to the course) and save.</p>';
      return;
    }
    if (data.error) {
      this._status.innerHTML = `<p class="error-box">Couldn't read grades from Canvas: ${escapeHtml(data.error)}</p>`;
      this._toolbar.innerHTML = '<button id="refresh-btn" class="secondary-btn">Try again</button>';
      return;
    }

    const { canvasCourse, students } = data;
    const courseLink = data.canvasUrl
      ? `<a href="${escapeHtml(`${data.canvasUrl}/courses/${canvasCourse.id}/gradebook`)}" target="_blank" rel="noopener">${escapeHtml(canvasCourse.name ?? `Canvas course ${canvasCourse.id}`)}</a>`
      : escapeHtml(canvasCourse.name ?? canvasCourse.id);
    this._status.innerHTML = `
      <p class="muted">
        ${courseLink} · ${canvasCourse.weighted ? 'groups weighted by percentage' : 'total is points earned / points possible'}
        · ${students.length} student${students.length === 1 ? '' : 's'}
        · fetched ${escapeHtml(new Date(data.fetchedAt).toLocaleTimeString())}
      </p>
      <p class="muted small">Scores are Canvas's current grades: work that isn't graded yet doesn't count, and each group's drop rules apply. The total is Canvas's own current score.</p>
    `;
    this._toolbar.innerHTML = `
      <button id="refresh-btn" class="secondary-btn">Refresh from Canvas</button>
      <button id="csv-btn" class="secondary-btn">Download CSV</button>
      <span id="gpa-summary" class="muted"></span>
    `;
    this._renderTable();
  }

  _settingsMessage(text, isError = false) {
    this._settingsStatus.textContent = text;
    this._settingsStatus.classList.toggle('error', isError);
  }

  _thresholds() {
    const t2 = parseThreshold(this._t2Input.value);
    const t4 = parseThreshold(this._t4Input.value);
    return validThresholds(t2, t4) ? { t2, t4 } : null;
  }

  _thresholdsChanged() {
    const saved = this.settings ?? {};
    const t2 = parseThreshold(this._t2Input.value);
    const t4 = parseThreshold(this._t4Input.value);
    const dirty = (t2 ?? null) !== (saved.gpa_threshold_2 ?? null) || (t4 ?? null) !== (saved.gpa_threshold_4 ?? null);
    if (dirty) this._settingsMessage('GPAs below use these thresholds. Save to keep them.');
    else if (this._settingsStatus.textContent.startsWith('GPAs below')) this._settingsMessage('');
    if (this._data?.students) this._renderTable();
  }

  _gpa(student) {
    const t = this._thresholds();
    return t ? gpaFor(student.total, t.t2, t.t4) : null;
  }

  _sortBy(col) {
    if (this._sortCol === col) this._sortDir = this._sortDir === 'asc' ? 'desc' : 'asc';
    else { this._sortCol = col; this._sortDir = col === 'name' ? 'asc' : 'desc'; }
    this._renderTable();
  }

  _sortValue(student, col) {
    if (col === 'name') return (student.sortable_name ?? '').toLowerCase();
    if (col === 'total') return student.total;
    if (col === 'gpa') return this._gpa(student);
    return student.groups[col.slice('group:'.length)];
  }

  _sorted() {
    const dir = this._sortDir === 'asc' ? 1 : -1;
    return [...this._data.students].sort((a, b) => {
      const va = this._sortValue(a, this._sortCol);
      const vb = this._sortValue(b, this._sortCol);
      // Blanks sort last either way.
      if (va == null || va === '') return vb == null || vb === '' ? 0 : 1;
      if (vb == null || vb === '') return -1;
      return (va < vb ? -1 : va > vb ? 1 : 0) * dir;
    });
  }

  _renderTable() {
    const { groups, students, canvasCourse } = this._data;
    if (students.length === 0) {
      this._table.innerHTML = '<p class="muted">No active students in the Canvas course.</p>';
      return;
    }
    const thresholds = this._thresholds();
    const header = (col, label, cls = '') => {
      const sorted = this._sortCol === col;
      const arrow = sorted ? (this._sortDir === 'asc' ? ' ▲' : ' ▼') : '';
      return `<th class="sortable${sorted ? ' sorted' : ''}${cls ? ` ${cls}` : ''}" data-col="${escapeHtml(col)}">${label}${arrow}</th>`;
    };

    const rows = this._sorted().map(s => {
      const gpa = this._gpa(s);
      return `
        <tr>
          <td><span class="student-name">${escapeHtml(s.name ?? '(no name)')}</span>${s.login_id ? `<span class="login">${escapeHtml(s.login_id)}</span>` : ''}</td>
          ${groups.map(g => `<td class="num">${formatPercent(s.groups[g.id])}</td>`).join('')}
          <td class="num total">${formatPercent(s.total)}</td>
          <td class="num gpa">${formatGpa(gpa)}</td>
        </tr>`;
    }).join('');

    this._table.innerHTML = `
      <table>
        <thead>
          <tr>
            ${header('name', 'Student')}
            ${groups.map(g => header(`group:${g.id}`, `${escapeHtml(g.name)}${canvasCourse.weighted ? `<span class="weight">${escapeHtml(String(g.weight))}%</span>` : ''}`, 'num')).join('')}
            ${header('total', 'Total', 'num')}
            ${header('gpa', 'GPA', 'num')}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      ${thresholds ? '' : '<p class="muted small">Set the 2.0 and 4.0 thresholds above to see GPAs.</p>'}
    `;

    const summary = document.getElementById('gpa-summary');
    if (summary) {
      const gpas = students.map(s => this._gpa(s)).filter(g => g != null);
      summary.textContent = gpas.length
        ? `Mean GPA ${(gpas.reduce((a, b) => a + b, 0) / gpas.length).toFixed(2)} across ${gpas.length} students`
        : '';
    }
  }

  _downloadCsv() {
    const { groups, canvasCourse } = this._data;
    const head = ['Name', 'Canvas login', ...groups.map(g => canvasCourse.weighted ? `${g.name} (${g.weight}%)` : g.name), 'Total %', 'GPA'];
    const round = v => (v == null ? '' : v.toFixed(2));
    const lines = [head.map(csvCell).join(',')];
    for (const s of this._sorted()) {
      const gpa = this._gpa(s);
      lines.push([
        s.name, s.login_id,
        ...groups.map(g => round(s.groups[g.id])),
        round(s.total), gpa == null ? '' : gpa.toFixed(1),
      ].map(csvCell).join(','));
    }
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `grades-${(canvasCourse.name ?? canvasCourse.id).replace(/[^\w.-]+/g, '_')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
  }
}
