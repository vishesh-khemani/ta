const ALL_APPS = ['auth', 'poll', 'code', 'hw', 'grade'];

const APP_COLORS = {
  auth:  '#2563eb',
  poll:  '#16a34a',
  code:  '#9333ea',
  hw:    '#ea580c',
  grade: '#dc2626',
};

const AGG_COLOR = '#374151';

const CODE_COLORS = {
  '400': '#f59e0b',
  '401': '#f97316',
  '403': '#ea580c',
  '404': '#dc2626',
  '422': '#db2777',
  '429': '#7c3aed',
  '500': '#991b1b',
  '502': '#7f1d1d',
  '503': '#6b21a8',
  '504': '#4c1d95',
};

let charts = {};
let currentHours = 1;
let viewMode = 'aggregate';
let selectedApps = new Set(ALL_APPS);
let selectedCodes = new Set();
let knownCodes = new Set();
let refreshTimer = null;
let lastData = null;

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function allTimestamps(data) {
  const ts = new Set();
  for (const buckets of Object.values(data.apps)) {
    for (const b of buckets) ts.add(b.ts);
  }
  for (const b of data.aggregate) ts.add(b.ts);
  return [...ts].sort((a, b) => a - b);
}

function makeDataset(label, buckets, labels, getValue, color, opts = {}) {
  const byTs = new Map(buckets.map(b => [b.ts, b]));
  return {
    label,
    data: labels.map(ts => {
      const b = byTs.get(ts);
      return b != null ? getValue(b) : null;
    }),
    borderColor: color,
    backgroundColor: 'transparent',
    borderWidth: opts.borderWidth ?? 2,
    borderDash: opts.borderDash ?? [],
    pointRadius: labels.length > 60 ? 0 : 3,
    spanGaps: true,
    tension: 0.2,
  };
}

function buildDatasets(data, labels, getVal, aggGetVal) {
  const bucketMinutes = data.bucket / 60;
  const datasets = [];

  if (viewMode === 'breakdown' || viewMode === 'both') {
    for (const [name, buckets] of Object.entries(data.apps)) {
      datasets.push(makeDataset(name, buckets, labels, b => getVal(b, bucketMinutes), APP_COLORS[name] ?? '#888'));
    }
  }

  if (viewMode === 'aggregate' || viewMode === 'both') {
    datasets.push(makeDataset(
      'total',
      data.aggregate,
      labels,
      b => (aggGetVal ?? getVal)(b, bucketMinutes),
      AGG_COLOR,
      { borderWidth: viewMode === 'aggregate' ? 2 : 3 }
    ));
  }

  return datasets;
}

function collectErrorCodes(data) {
  const codes = new Set();
  const scan = buckets => { for (const b of buckets) for (const c of Object.keys(b.errorsByCode ?? {})) codes.add(c); };
  for (const buckets of Object.values(data.apps)) scan(buckets);
  scan(data.aggregate);
  return [...codes].sort();
}

function syncCodeFilter(data) {
  const codes = collectErrorCodes(data);
  const container = document.getElementById('code-filter');
  let added = false;
  for (const code of codes) {
    if (knownCodes.has(code)) continue;
    knownCodes.add(code);
    selectedCodes.add(code);
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'code-cb';
    cb.value = code;
    cb.checked = true;
    cb.addEventListener('change', () => {
      if (cb.checked) selectedCodes.add(code);
      else selectedCodes.delete(code);
      if (lastData) renderCharts(lastData);
    });
    label.append(cb, ` ${code}`);
    container.appendChild(label);
    added = true;
  }
  if (added) container.classList.toggle('hidden', knownCodes.size === 0);
}

function buildErrorDatasets(data, labels) {
  const bm = data.bucket / 60;
  const codes = collectErrorCodes(data).filter(c => selectedCodes.has(c));
  const datasets = [];

  if (viewMode === 'breakdown' || viewMode === 'both') {
    for (const [name, buckets] of Object.entries(data.apps)) {
      const color = APP_COLORS[name] ?? '#888';
      for (const code of codes) {
        datasets.push(makeDataset(
          `${name} ${code}`,
          buckets,
          labels,
          b => (b.errorsByCode?.[code] ?? 0) / bm,
          color,
          { borderDash: code.startsWith('5') ? [] : [4, 4] }
        ));
      }
    }
  }

  if (viewMode === 'aggregate' || viewMode === 'both') {
    const w = viewMode === 'aggregate' ? 2 : 3;
    for (const code of codes) {
      datasets.push(makeDataset(
        viewMode === 'both' ? `total ${code}` : code,
        data.aggregate,
        labels,
        b => (b.errorsByCode?.[code] ?? 0) / bm,
        CODE_COLORS[code] ?? '#6b7280',
        { borderWidth: w }
      ));
    }
  }

  return datasets;
}

function buildLatencyDatasets(data, labels) {
  const datasets = [];

  if (viewMode === 'breakdown' || viewMode === 'both') {
    for (const [name, buckets] of Object.entries(data.apps)) {
      const color = APP_COLORS[name] ?? '#888';
      datasets.push(makeDataset(`${name} p95`, buckets, labels, b => b.p95, color));
      datasets.push(makeDataset(`${name} p50`, buckets, labels, b => b.p50, color, { borderDash: [4, 4] }));
    }
  }

  if (viewMode === 'aggregate' || viewMode === 'both') {
    const w = viewMode === 'aggregate' ? 2 : 3;
    datasets.push(makeDataset('total p95', data.aggregate, labels, b => b.p95, AGG_COLOR, { borderWidth: w }));
    datasets.push(makeDataset('total p50', data.aggregate, labels, b => b.p50, AGG_COLOR, { borderWidth: w, borderDash: [4, 4] }));
  }

  return datasets;
}

function renderCharts(data) {
  const labels = allTimestamps(data);
  const labelStrings = labels.map(fmtTime);

  const chartConfigs = [
    {
      id: 'chart-requests',
      yLabel: 'req/min',
      datasets: buildDatasets(data, labels, (b, bm) => b.requests / bm),
    },
    {
      id: 'chart-errors',
      yLabel: 'err/min',
      datasets: buildErrorDatasets(data, labels),
    },
    {
      id: 'chart-latency',
      yLabel: 'ms',
      datasets: buildLatencyDatasets(data, labels),
    },
  ];

  for (const { id, datasets, yLabel } of chartConfigs) {
    if (charts[id]) charts[id].destroy();
    charts[id] = new Chart(document.getElementById(id), {
      type: 'line',
      data: { labels: labelStrings, datasets },
      options: {
        responsive: true,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12 } },
          tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: ${ctx.parsed.y?.toFixed(1) ?? '-'}` } },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 10 } },
          y: { beginAtZero: true, title: { display: true, text: yLabel } },
        },
      },
    });
  }

  document.getElementById('last-updated').textContent =
    'Updated ' + new Date().toLocaleTimeString();
}

async function load() {
  const now = Date.now();
  const from = now - currentHours * 60 * 60 * 1000;
  const bucket = currentHours <= 1 ? 60 : currentHours <= 6 ? 300 : 900;
  const params = new URLSearchParams({ from, to: now, bucket });
  if (selectedApps.size < ALL_APPS.length) {
    params.set('apps', [...selectedApps].join(','));
  }
  try {
    const res = await fetch(`/api/metrics?${params}`);
    if (!res.ok) { console.error('metrics fetch failed:', res.status); return; }
    lastData = await res.json();
    syncCodeFilter(lastData);
    renderCharts(lastData);
  } catch (err) {
    console.error('metrics fetch error:', err);
  }
}

function scheduleRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(load, 30_000);
}

async function init() {
  const meRes = await fetch('/api/me');
  if (!meRes.ok) return;
  const me = await meRes.json();
  if (!me.isAdmin) {
    document.body.innerHTML = '<p style="padding:2rem;color:#dc2626">Admin access required.</p>';
    return;
  }
  document.getElementById('user-info').innerHTML =
    `<span class="user-badge">${me.github_username}</span> <span class="admin-badge">admin</span>`;

  // Time range
  document.querySelectorAll('.range-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.range-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentHours = Number(btn.dataset.hours);
      load();
    });
  });

  // Mode
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      viewMode = btn.dataset.mode;
      if (lastData) renderCharts(lastData);
    });
  });

  // App filter checkboxes
  document.querySelectorAll('.app-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.checked) selectedApps.add(cb.value);
      else selectedApps.delete(cb.value);
      load();
    });
  });

  await load();
  scheduleRefresh();
}

init();
