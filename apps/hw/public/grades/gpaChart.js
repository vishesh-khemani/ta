import { niceAxis } from './stats.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Draws the GPA distribution: one column per band, counts on a single
// baseline. `you` names a band to mark with a "You" label (text, not color).
export function renderGpaChart(container, bins, { title = 'GPA distribution', subtitle = '', you = null } = {}) {
  const axis = niceAxis(Math.max(...bins.map(b => b.count)));
  const ticks = [];
  for (let v = 0; v <= axis.max; v += axis.step) ticks.push(v);
  const pct = v => (100 * v) / axis.max;
  const plural = n => `${n} student${n === 1 ? '' : 's'}`;
  const tip = b => `GPA ${b.label}: ${plural(b.count)}${b.label === you ? ' (including you)' : ''}`;
  container.innerHTML = `
    <figure class="gpa-chart">
      <h2>${escapeHtml(title)}</h2>
      ${subtitle ? `<p class="chart-sub">${escapeHtml(subtitle)}</p>` : ''}
      <div class="chart">
        <div class="y-axis" aria-hidden="true">
          ${ticks.map(v => `<span class="y-tick" style="bottom:${pct(v)}%">${v}</span>`).join('')}
        </div>
        <div class="plot" role="list" aria-label="${escapeHtml(title)}">
          ${ticks.slice(1).map(v => `<div class="gridline" style="bottom:${pct(v)}%"></div>`).join('')}
          ${bins.map(b => `
            <div class="slot${b.label === you ? ' you' : ''}" role="listitem" tabindex="0" data-tip="${escapeHtml(tip(b))}" aria-label="${escapeHtml(tip(b))}">
              <div class="bar" style="height:${pct(b.count)}%">${b.label === you ? '<span class="you-label">You</span>' : ''}</div>
            </div>`).join('')}
        </div>
        <div class="x-labels" aria-hidden="true">${bins.map(b => `<span class="x-label${b.label === you ? ' you' : ''}">${escapeHtml(b.label)}</span>`).join('')}</div>
        <div class="chart-tip" hidden></div>
      </div>
      <details class="chart-table">
        <summary>Show as a table</summary>
        <table>
          <thead><tr><th>GPA</th><th class="num">Students</th></tr></thead>
          <tbody>${bins.map(b => `<tr><td>${escapeHtml(b.label)}${b.label === you ? ' (you)' : ''}</td><td class="num">${b.count}</td></tr>`).join('')}</tbody>
        </table>
      </details>
    </figure>`;
}

// One tooltip per chart container, on hover and keyboard focus. Call once:
// it survives re-renders of the container's contents.
export function attachChartTooltip(container) {
  const show = (e) => {
    const slot = e.target.closest?.('.slot');
    const tip = container.querySelector('.chart-tip');
    if (!slot || !tip) return;
    tip.textContent = slot.dataset.tip;
    const origin = container.querySelector('.chart').getBoundingClientRect();
    const box = slot.getBoundingClientRect();
    const bar = slot.querySelector('.bar').getBoundingClientRect();
    tip.style.left = `${box.left - origin.left + box.width / 2}px`;
    tip.style.top = `${Math.min(bar.top, box.bottom - 2) - origin.top}px`;
    tip.hidden = false;
  };
  const hide = () => { const tip = container.querySelector('.chart-tip'); if (tip) tip.hidden = true; };
  container.addEventListener('mouseover', show);
  container.addEventListener('focusin', show);
  container.addEventListener('mouseleave', hide);
  container.addEventListener('focusout', hide);
}
