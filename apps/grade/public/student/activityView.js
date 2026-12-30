import { escapeHtml } from '/testResults.js';

// The "Edit activity" section: what hw's workspace recorded about how this
// student's code arrived. Graders read it as prompts for a conversation.

const COLORS = { explained: '#257de0', unexplained: '#f47230' }; // validated categorical slots 1 and 2
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_SAVE_ROWS = 100;

const num = n => Number(n ?? 0).toLocaleString();

function duration(ms) {
  const minutes = Math.round((ms ?? 0) / 60000);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function when(iso) {
  return iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
}

function flagText(f, thresholds, context) {
  const file = `<code>${escapeHtml(f.path ?? '')}</code>`;
  switch (f.type) {
    case 'unexplained_insert':
      return `${escapeHtml(when(f.at))}: a save added ${num(f.added)} characters to ${file}, but only ${num(f.explained)} were typed or pasted from inside the workspace since the save before.`;
    case 'blocked_paste':
      return `${escapeHtml(when(f.at))}: tried ${f.count === 1 ? 'once' : `${f.count} times`} to paste ${num(f.chars)} characters from outside the workspace into ${file} (blocked).`;
    case 'large_paste':
      return `${escapeHtml(when(f.at))}: pasted ${num(f.chars)} characters, copied inside the workspace, into ${file} within a minute.`;
    case 'fast_typing':
      return `${escapeHtml(when(f.at))}: ${num(f.chars)} characters reported as typed into ${file} in one minute (over ${num(thresholds?.typedPerMinute)}).`;
    case 'low_active_time':
      return `Active editing time (${duration(f.active_ms)}) is under ${Math.round((thresholds?.lowActiveShare ?? 0.1) * 100)}% of the class median (${duration(context?.median_active_ms)}), for a typical amount of code.`;
    default:
      return escapeHtml(f.type);
  }
}

// Bars per hour (per day past three days) from the first activity to the last.
function bins(buckets, saves) {
  const times = [...buckets.map(b => Date.parse(b.bucket_start)), ...saves.map(s => Date.parse(s.saved_at))].filter(Number.isFinite);
  if (times.length === 0) return null;
  const first = Math.min(...times), last = Math.max(...times);
  const size = last - first > 3 * DAY_MS ? DAY_MS : HOUR_MS;
  const start = size === DAY_MS ? new Date(first).setHours(0, 0, 0, 0) : first - (first % HOUR_MS);
  const count = Math.min(Math.floor((last - start) / size) + 1, 400);
  const out = Array.from({ length: count }, (_, i) => ({ start: start + i * size, explained: 0, unexplained: 0 }));
  const at = t => out[Math.min(Math.max(Math.floor((t - start) / size), 0), count - 1)];
  for (const b of buckets) at(Date.parse(b.bucket_start)).explained += b.typed_chars + b.paste_chars + b.history_chars;
  for (const s of saves) at(Date.parse(s.saved_at)).unexplained += s.unexplained_chars;
  return { bins: out, size };
}

function chartHtml(buckets, saves) {
  const data = bins(buckets, saves);
  if (!data) return '';
  const W = 860, H = 130, PAD_L = 44, PAD_B = 18, GAP = 2;
  const plotW = W - PAD_L, plotH = H - PAD_B;
  const max = Math.max(1, ...data.bins.map(b => b.explained + b.unexplained));
  const slot = plotW / data.bins.length;
  const barW = Math.max(1, Math.min(slot - GAP, 24));
  const y = v => plotH - (v / max) * plotH;
  const label = t => data.size === DAY_MS
    ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' });
  const tickEvery = Math.max(1, Math.ceil(data.bins.length / 8));
  const bars = data.bins.map((b, i) => {
    const x = PAD_L + i * slot + (slot - barW) / 2;
    const r = Math.min(4, barW / 2);
    const hE = plotH - y(b.explained);
    const hU = plotH - y(b.unexplained);
    const tip = `${label(b.start)}: ${num(b.explained)} typed or pasted from inside · ${num(b.unexplained)} not typed`;
    const seg = [];
    if (hE > 0) seg.push(`<rect x="${x}" y="${plotH - hE}" width="${barW}" height="${hE}" rx="${hU > 0 ? 0 : r}" fill="${COLORS.explained}"/>`);
    if (hU > 0) {
      const top = plotH - hE - (hE > 0 ? GAP : 0) - hU;
      seg.push(`<rect x="${x}" y="${top}" width="${barW}" height="${hU}" rx="${r}" fill="${COLORS.unexplained}"/>`);
    }
    const tick = i % tickEvery === 0 ? `<text class="axis" x="${x + barW / 2}" y="${H - 4}" text-anchor="middle">${escapeHtml(label(b.start))}</text>` : '';
    return `<g class="activity-bar" data-tip="${escapeHtml(tip)}"><rect x="${PAD_L + i * slot}" y="0" width="${slot}" height="${plotH}" fill="transparent"/>${seg.join('')}</g>${tick}`;
  }).join('');
  const grid = `<line x1="${PAD_L}" y1="${plotH}" x2="${W}" y2="${plotH}" stroke="#e5e7eb"/>
    <text class="axis" x="${PAD_L - 6}" y="10" text-anchor="end">${num(max)}</text>
    <text class="axis" x="${PAD_L - 6}" y="${plotH}" text-anchor="end">0</text>`;
  return `<div class="activity-chart">
      <div class="activity-legend" aria-hidden="true"><span><i style="background:${COLORS.explained}"></i>Typed or pasted from inside the workspace</span><span><i style="background:${COLORS.unexplained}"></i>Saved but not typed</span></div>
      <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Characters per ${data.size === DAY_MS ? 'day' : 'hour'}; the saves table below has the same data">${grid}${bars}</svg>
    </div>`;
}

function savesTable(saves) {
  if (saves.length === 0) return '<p class="activity-caveat">No saves recorded.</p>';
  const rows = saves.slice(-MAX_SAVE_ROWS).reverse().map(s => `<tr class="${s.flagged ? 'flagged' : ''}">
      <td>${escapeHtml(when(s.saved_at))}</td><td><code>${escapeHtml(s.file_path)}</code></td>
      <td class="num">${num(s.added_chars)}</td><td class="num">${num(s.explained_chars)}</td><td class="num">${num(s.unexplained_chars)}</td>
    </tr>`).join('');
  return `<details><summary>Saves${saves.length > MAX_SAVE_ROWS ? ` (latest ${MAX_SAVE_ROWS} of ${saves.length})` : ` (${saves.length})`}</summary>
      <table class="activity-saves"><thead><tr><th>Saved</th><th>File</th><th class="num">Added</th><th class="num">Typed or pasted</th><th class="num">Not typed</th></tr></thead><tbody>${rows}</tbody></table>
    </details>`;
}

// data: hw's activity response, null while loading, or { error }.
export function activityHtml(data) {
  if (!data) return '<details><summary>Edit activity</summary><div class="activity-body">Loading...</div></details>';
  if (data.error) return `<details><summary>Edit activity</summary><div class="activity-body">Couldn't load activity: ${escapeHtml(data.error)}</div></details>`;
  const { summary: s, flags, thresholds, context } = data;
  const badge = `<span class="activity-flag-count${flags.length ? '' : ' none'}">${flags.length ? `${flags.length} flag${flags.length === 1 ? '' : 's'}` : 'no flags'}</span>`;
  if (s.saves === 0 && s.changes === 0) {
    return `<details><summary>Edit activity ${badge}</summary><div class="activity-body"><p class="activity-caveat">Nothing recorded: the student hasn't edited in the hw workspace (or did so before edit activity was recorded).</p></div></details>`;
  }
  const flaggedAt = new Set(flags.filter(f => f.type === 'unexplained_insert').map(f => `${f.at}\0${f.path}`));
  const saves = data.saves.map(x => ({ ...x, flagged: flaggedAt.has(`${x.saved_at}\0${x.file_path}`) }));
  const tile = (v, k) => `<div class="activity-tile"><div class="v">${v}</div><div class="k">${k}</div></div>`;
  return `<details${flags.length ? ' open' : ''}><summary>Edit activity ${badge}</summary>
    <div class="activity-body">
      <p class="activity-caveat">How the code reached the workspace. A flag is a reason to ask the student about their work, not proof of anything. It can't see code retyped from another screen, and a determined student can fake the counts.</p>
      <div class="activity-tiles">
        ${tile(duration(s.active_ms), `active editing${context ? ` · class median ${duration(context.median_active_ms)}` : ''}`)}
        ${tile(num(s.typed_chars), 'characters typed')}
        ${tile(num(s.paste_chars), 'pasted from inside')}
        ${tile(num(s.added_chars), 'characters saved')}
        ${tile(num(s.unexplained_chars), 'saved but not typed')}
        ${tile(num(s.blocked_pastes), 'blocked pastes')}
      </div>
      ${flags.length ? `<ul class="activity-flags">${flags.map(f => `<li>${flagText(f, thresholds, context)}</li>`).join('')}</ul>` : ''}
      ${chartHtml(data.buckets, saves)}
      ${savesTable(saves)}
    </div>
  </details>`;
}

// Hover tooltips for the chart's bars.
export function wireActivityChart(root) {
  let tip = null;
  root.addEventListener('mousemove', e => {
    const bar = e.target.closest?.('.activity-bar');
    if (!bar) { tip?.remove(); tip = null; return; }
    tip ??= document.body.appendChild(Object.assign(document.createElement('div'), { className: 'activity-tip' }));
    tip.textContent = bar.dataset.tip;
    tip.style.left = `${e.clientX + 12}px`;
    tip.style.top = `${e.clientY + 12}px`;
  });
  root.addEventListener('mouseleave', () => { tip?.remove(); tip = null; });
}
