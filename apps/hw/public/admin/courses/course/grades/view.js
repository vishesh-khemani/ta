import { renderUserBadge } from '/user.js';
import { gpaFor, validThresholds } from '/grades/gpa.js';
import { summarize, binGpas } from '/grades/stats.js';
import { renderGpaChart, attachChartTooltip } from '/grades/gpaChart.js';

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
    this._t2Input = document.getElementById('gpa-2-input');
    this._t4Input = document.getElementById('gpa-4-input');
    this._settingsStatus = document.getElementById('settings-status');
    this._status = document.getElementById('grades-status');
    this._toolbar = document.getElementById('grades-toolbar');
    this._table = document.getElementById('grades-table');
    this._tiles = document.getElementById('grades-tiles');
    this._chart = document.getElementById('gpa-chart');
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
    attachChartTooltip(this._chart);
    this._t2Input.addEventListener('input', () => this._thresholdsChanged());
    this._t4Input.addEventListener('input', () => this._thresholdsChanged());
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  renderCourse(course) {
    this._courseId = course.id;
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
      const t2 = parseThreshold(this._t2Input.value);
      const t4 = parseThreshold(this._t4Input.value);
      if (t2 === undefined || t4 === undefined) return this._settingsMessage('Thresholds must be numbers.', true);
      if ((t2 == null) !== (t4 == null)) return this._settingsMessage('Set both thresholds, or neither.', true);
      if (t2 != null && !validThresholds(t2, t4)) return this._settingsMessage('The 4.0 threshold must be above the 2.0 threshold.', true);
      const settings = { gpa_threshold_2: t2, gpa_threshold_4: t4 };
      const button = this._settingsForm.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        await handler(settings);
        this.settings = { ...this.settings, gpa_threshold_2: t2, gpa_threshold_4: t4 };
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
      this._t2Input.value = data.settings.gpa_threshold_2 ?? '';
      this._t4Input.value = data.settings.gpa_threshold_4 ?? '';
    }
    this._toolbar.innerHTML = '';
    this._table.innerHTML = '';
    this._tiles.innerHTML = '';
    this._chart.innerHTML = '';

    if (!data.canvasConfigured) {
      this._status.innerHTML = `<p class="error-box">Canvas isn't set up on this server. Add <code>CANVAS_URL</code> (e.g. https://canvas.example.edu) and <code>CANVAS_TOKEN</code> (an access token from a teacher's Canvas account settings) to hw's environment, then restart hw.</p>`;
      return;
    }
    if (!data.settings.canvas_course_id) {
      this._status.innerHTML = '<p class="muted">This course has no Canvas course yet. Set it in the course\'s settings on the <a href="/admin/courses/">courses page</a> (Edit → Canvas course).</p>';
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
      <p class="muted small">Scores are Canvas's current grades: work that isn't graded yet doesn't count, and each group's drop rules apply. The total is Canvas's own current score. Grades you haven't posted are included here; students see only posted grades.</p>
      ${this._studentViewHtml(data)}
    `;
    this._toolbar.innerHTML = `
      <button id="refresh-btn" class="secondary-btn">Refresh from Canvas</button>
      <button id="csv-btn" class="secondary-btn">Download CSV</button>
    `;
    this._renderTable();
  }

  // Students find their own grades through a "GitHub" column in the Canvas
  // gradebook; this says whether it's there and who it doesn't cover.
  _studentViewHtml(data) {
    const gh = data.github;
    if (!gh?.column) {
      return `<div class="student-view">
        <p class="muted">Students can't see their grades yet: the Canvas gradebook needs a column holding each student's GitHub username.</p>
        <button id="github-col-btn" class="secondary-btn">Create GitHub column in Canvas</button>
        <span id="github-col-status" class="muted small"></span>
      </div>`;
    }
    const list = names => names.map(n => escapeHtml(n ?? '(no name)')).join(', ');
    const problems = [
      gh.missing.length && `No GitHub username for ${gh.missing.length}: ${list(gh.missing)}.`,
      gh.invalid.length && `Not a GitHub username for ${gh.invalid.length}: ${list(gh.invalid)}.`,
      ...gh.duplicates.map(d => `<strong>${escapeHtml(d.login)}</strong> is entered for more than one student (${list(d.names)}); none of them can see grades until it's fixed.`),
    ].filter(Boolean);
    return `<div class="student-view">
      <p class="muted">Students see their own grades at <a href="/grades/?course=${encodeURIComponent(this._courseId)}">their grades page</a>, matched by the <strong>${escapeHtml(gh.column)}</strong> column in Canvas. Use “view” next to a student to see their page.</p>
      ${problems.map(p => `<p class="muted small">${p}</p>`).join('')}
    </div>`;
  }

  onCreateGithubColumn(handler) {
    this._status.addEventListener('click', async (e) => {
      const button = e.target.closest('#github-col-btn');
      if (!button) return;
      button.disabled = true;
      const status = this._status.querySelector('#github-col-status');
      try {
        await handler();
      } catch (err) {
        status.textContent = err.message;
        button.disabled = false;
      }
    });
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
          <td><span class="student-name">${escapeHtml(s.name ?? '(no name)')}</span>${s.login_id ? `<span class="login">${escapeHtml(s.login_id)}</span>` : ''}${s.github_user ? `<span class="login">${escapeHtml(s.github_user)} · <a href="/grades/?course=${encodeURIComponent(this._courseId)}&amp;user=${encodeURIComponent(s.github_user)}">view</a></span>` : ''}</td>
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
        <tfoot>${this._summaryRows(groups, students)}</tfoot>
      </table>
      ${thresholds ? '' : '<p class="muted small">Set the 2.0 and 4.0 thresholds above to see GPAs.</p>'}
    `;
    this._renderTiles(students);
    this._renderChart(students);
  }

  // Mean, median, spread and range of every column, over students with a value.
  _summaryRows(groups, students) {
    const columns = [
      ...groups.map(g => ({ stats: summarize(students.map(s => s.groups[g.id])), fmt: formatPercent })),
      { stats: summarize(students.map(s => s.total)), fmt: formatPercent },
      { stats: summarize(students.map(s => this._gpa(s))), fmt: v => (v == null ? '–' : v.toFixed(2)) },
    ];
    const pp = v => (v == null ? '–' : `${v.toFixed(1)} pts`);
    const rows = [
      ['Mean', 'mean'],
      ['Median', 'median'],
      ['Std dev', 'sd', (c, v) => (c.fmt === formatPercent ? pp(v) : c.fmt(v))],
      ['Lowest', 'min'],
      ['Highest', 'max'],
      ['Graded', 'n', (_, v) => String(v)],
    ];
    return rows.map(([label, key, fmt]) => `
      <tr>
        <td class="stat-label">${label}</td>
        ${columns.map(c => `<td class="num">${(fmt ?? ((col, v) => col.fmt(v)))(c, c.stats[key])}</td>`).join('')}
      </tr>`).join('');
  }

  _renderTiles(students) {
    const totals = summarize(students.map(s => s.total));
    const gpaValues = students.map(s => this._gpa(s));
    const gpas = summarize(gpaValues);
    const graded = gpaValues.filter(g => g != null);
    const below2 = graded.filter(g => g < 2).length;
    const tile = (label, value, note = '') => `
      <div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div>${note ? `<div class="tile-note">${note}</div>` : ''}</div>`;
    this._tiles.innerHTML = [
      tile('Students with a total', `${totals.n}`, totals.n < students.length ? `of ${students.length}` : ''),
      tile('Mean total', formatPercent(totals.mean), totals.n ? `median ${formatPercent(totals.median)}` : ''),
      tile('Mean GPA', gpas.mean == null ? '–' : gpas.mean.toFixed(2), gpas.n ? `median ${gpas.median.toFixed(1)}` : 'set thresholds'),
      tile('Below 2.0', graded.length ? `${below2}` : '–', graded.length ? `${Math.round((100 * below2) / graded.length)}% of students` : ''),
    ].join('');
  }

  _renderChart(students) {
    const gpas = students.map(s => this._gpa(s)).filter(g => g != null);
    if (!gpas.length) {
      this._chart.innerHTML = '';
      return;
    }
    renderGpaChart(this._chart, binGpas(gpas), { subtitle: 'Students per GPA band, from the thresholds above' });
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
