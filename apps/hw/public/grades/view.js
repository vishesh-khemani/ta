import { renderUserBadge } from '/user.js';
import { renderGpaChart, attachChartTooltip } from '/grades/gpaChart.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const pct = v => (v == null ? '–' : `${v.toFixed(1)}%`);
const gpa = v => (v == null ? '–' : v.toFixed(1));

function ordinal(n) {
  const r = Math.round(n);
  const s = (r % 100 >= 11 && r % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[r % 10] ?? 'th');
  return `${r}${s}`;
}

export class MyGradesView {
  constructor() {
    this._userBadge = document.getElementById('user-badge');
    this._content = document.getElementById('content');
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  showError(msg) {
    this._content.innerHTML = `<div class="error-box">${escapeHtml(msg)}</div>`;
  }

  render(data, { preview = null } = {}) {
    const courseLabel = data.course.name ?? data.course.github_org;
    document.title = `Grades · ${courseLabel}`;
    const header = `
      <h1>Your grades</h1>
      <p class="course-name">${escapeHtml(courseLabel)}${data.canvasCourse?.name ? ` · Canvas: ${escapeHtml(data.canvasCourse.name)}` : ''}</p>
      ${preview ? `<p class="notice">Previewing as <strong>${escapeHtml(preview)}</strong>.</p>` : ''}`;
    if (!data.available) {
      this._content.innerHTML = `${header}<p class="notice">${escapeHtml(data.message)}</p>`;
      return;
    }

    const { me, groups, classStats: cs, percentile, gpaDistribution } = data;
    const tiles = [
      { label: 'Your total', value: pct(me.total) },
      me.gpa != null && { label: 'Your GPA', value: gpa(me.gpa), note: cs.gpa && !cs.gpa.hidden ? `class median ${gpa(cs.gpa.median)}` : '' },
      !cs.total.hidden && { label: 'Class median total', value: pct(cs.total.median), note: `mean ${pct(cs.total.mean)}` },
      percentile != null && me.total != null && { label: 'Your standing', value: `${ordinal(percentile)}`, note: 'percentile in the class' },
    ].filter(Boolean);

    const statCells = s => (s.hidden
      ? '<td class="num muted" colspan="3">Too few graded to show</td>'
      : `<td class="num">${pct(s.mean)}</td><td class="num">${pct(s.median)}</td><td class="num">${pct(s.q1)} – ${pct(s.q3)}</td>`);
    const rows = groups.map(g => `
      <tr>
        <td>${escapeHtml(g.name)}</td>
        ${data.canvasCourse.weighted ? `<td class="num">${g.weight}%</td>` : ''}
        <td class="num you">${pct(me.groups[g.id])}</td>
        ${statCells(cs.groups[g.id])}
      </tr>`).join('');

    this._content.innerHTML = `
      ${header}
      <div class="tiles">${tiles.map(t => `
        <div class="tile">
          <div class="tile-label">${escapeHtml(t.label)}</div>
          <div class="tile-value">${escapeHtml(t.value)}</div>
          ${t.note ? `<div class="tile-note">${escapeHtml(t.note)}</div>` : ''}
        </div>`).join('')}
      </div>
      <h2>By assignment group</h2>
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Group</th>${data.canvasCourse.weighted ? '<th class="num">Weight</th>' : ''}
            <th class="num">You</th><th class="num">Class mean</th><th class="num">Median</th><th class="num">Middle 50%</th>
          </tr></thead>
          <tbody>
            ${rows}
            <tr class="total-row">
              <td>Total</td>${data.canvasCourse.weighted ? '<td></td>' : ''}
              <td class="num you">${pct(me.total)}</td>
              ${statCells(cs.total)}
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted small">Only grades your instructor has posted in Canvas count, for you and for the class. Class figures are shown only when at least 5 students have grades.</p>
      <div id="gpa-chart"></div>
      <p class="muted small">Updated ${escapeHtml(new Date(data.fetchedAt).toLocaleString())}.</p>`;

    if (gpaDistribution) {
      const chart = this._content.querySelector('#gpa-chart');
      renderGpaChart(chart, gpaDistribution.bins, {
        title: 'Class GPA distribution',
        subtitle: 'Students in each GPA band, from posted grades',
        you: gpaDistribution.you,
      });
      attachChartTooltip(chart);
    }
  }
}
