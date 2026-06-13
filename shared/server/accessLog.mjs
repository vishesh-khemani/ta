import { mkdirSync, appendFileSync, statSync, renameSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';


function rotate(logPath, maxRotations) {
  try {
    const size = statSync(logPath).size;
    if (size === 0) return;
    for (let i = maxRotations; i >= 1; i--) {
      const from = i === 1 ? logPath : `${logPath}.${i - 1}`;
      const to = `${logPath}.${i}`;
      try { renameSync(from, to); } catch { /* ENOENT fine */ }
    }
  } catch { /* ENOENT fine */ }
}


export async function readLogs(logPath, maxRotations = 5) {
  return readEntries(logPath, maxRotations);
}

async function readEntries(logPath, maxRotations) {
  const files = [];
  for (let i = maxRotations; i >= 1; i--) files.push(`${logPath}.${i}`);
  files.push(logPath);
  const entries = [];
  for (const f of files) {
    try {
      const text = await readFile(f, 'utf8');
      for (const line of text.split('\n')) {
        if (!line) continue;
        try { entries.push(JSON.parse(line)); } catch { /* skip malformed */ }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('access log read error:', f, err);
    }
  }
  return entries;
}

function filterAndSort(entries, params) {
  let result = entries;
  if (params.user) result = result.filter(e => e.github_username === params.user);
  if (params.method) result = result.filter(e => e.method === params.method.toUpperCase());
  if (params.path) result = result.filter(e => e.path.startsWith(params.path));
  if (params.status) {
    const s = parseInt(params.status, 10);
    result = result.filter(e => e.status === s);
  }
  if (params.from) {
    const from = isNaN(Number(params.from)) ? new Date(params.from).getTime() : Number(params.from);
    result = result.filter(e => e.ts >= from);
  }
  if (params.to) {
    const to = isNaN(Number(params.to)) ? new Date(params.to).getTime() : Number(params.to);
    result = result.filter(e => e.ts <= to);
  }
  const sort = params.sort ?? 'ts';
  const desc = (params.order ?? 'desc') === 'desc';
  result.sort((a, b) => {
    const av = a[sort] ?? 0, bv = b[sort] ?? 0;
    return desc ? (bv > av ? 1 : bv < av ? -1 : 0) : (av > bv ? 1 : av < bv ? -1 : 0);
  });
  const limit = params.limit ? parseInt(params.limit, 10) : 1000;
  return result.slice(0, limit);
}

function buildHtml(title) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} - Access Logs</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:system-ui,sans-serif;font-size:14px;background:#f5f5f5;color:#222}
  h1{padding:16px;background:#fff;border-bottom:1px solid #ddd;font-size:18px}
  #filters{display:flex;flex-wrap:wrap;gap:8px;padding:12px 16px;background:#fff;border-bottom:1px solid #ddd}
  #filters input,#filters select{padding:5px 8px;border:1px solid #ccc;border-radius:4px;font-size:13px;min-width:120px}
  #filters label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:#555}
  #filters button{padding:5px 14px;border:none;border-radius:4px;background:#0070f3;color:#fff;cursor:pointer;align-self:flex-end}
  #meta{padding:8px 16px;font-size:12px;color:#666}
  .wrap{overflow-x:auto;padding:0 16px 24px}
  table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #ddd;border-radius:6px;overflow:hidden;margin-top:8px}
  th{background:#f0f0f0;text-align:left;padding:8px 10px;font-size:13px;cursor:pointer;user-select:none;white-space:nowrap}
  th:hover{background:#e4e4e4}
  th.asc::after{content:" ▲"}
  th.desc::after{content:" ▼"}
  td{padding:7px 10px;border-top:1px solid #eee;font-size:13px;white-space:nowrap}
  td.path{max-width:320px;overflow:hidden;text-overflow:ellipsis;font-family:monospace}
  .s2xx{color:#166534;background:#dcfce7;border-radius:3px;padding:1px 6px}
  .s3xx{color:#92400e;background:#fef3c7;border-radius:3px;padding:1px 6px}
  .s4xx,.s5xx{color:#991b1b;background:#fee2e2;border-radius:3px;padding:1px 6px}
  .lat-slow{color:#b45309}
  #empty{padding:32px;text-align:center;color:#999}
</style>
</head>
<body>
<h1>${title} - Access Logs</h1>
<div id="filters">
  <label>User<input id="f-user" placeholder="github username"></label>
  <label>Method<select id="f-method">
    <option value="">All</option>
    <option>GET</option><option>POST</option><option>PATCH</option><option>PUT</option><option>DELETE</option><option>OPTIONS</option>
  </select></label>
  <label>Path prefix<input id="f-path" placeholder="/api/..."></label>
  <label>Status<input id="f-status" placeholder="200" type="number" style="width:80px"></label>
  <label>From<input id="f-from" type="datetime-local"></label>
  <label>To<input id="f-to" type="datetime-local"></label>
  <label>Limit<input id="f-limit" type="number" value="1000" style="width:80px"></label>
  <button onclick="load()">Apply</button>
</div>
<div id="meta"></div>
<div class="wrap">
  <table>
    <thead><tr>
      <th data-col="ts">Time</th>
      <th data-col="method">Method</th>
      <th data-col="path">Path</th>
      <th data-col="github_username">User</th>
      <th data-col="status">Status</th>
      <th data-col="latencyMs">Latency</th>
    </tr></thead>
    <tbody id="tbody"></tbody>
  </table>
  <div id="empty" style="display:none">No entries match the current filters.</div>
</div>
<script>
let sortCol = 'ts', sortOrder = 'desc';

function qs(id){ return document.getElementById(id) }
function localToMs(s){ return s ? new Date(s).getTime() : null }
function statusClass(s){
  if(s>=500) return 's5xx';
  if(s>=400) return 's4xx';
  if(s>=300) return 's3xx';
  return 's2xx';
}

function buildUrl(){
  const p = new URLSearchParams();
  p.set('format','json');
  const user=qs('f-user').value.trim(); if(user) p.set('user',user);
  const method=qs('f-method').value; if(method) p.set('method',method);
  const path=qs('f-path').value.trim(); if(path) p.set('path',path);
  const status=qs('f-status').value.trim(); if(status) p.set('status',status);
  const from=localToMs(qs('f-from').value); if(from) p.set('from',from);
  const to=localToMs(qs('f-to').value); if(to) p.set('to',to);
  const limit=qs('f-limit').value.trim(); if(limit) p.set('limit',limit);
  p.set('sort',sortCol);
  p.set('order',sortOrder);
  return '/logs/access?'+p.toString();
}

function syncUrl(){
  const url=buildUrl().replace('format=json&','').replace('&format=json','').replace('format=json','');
  history.replaceState(null,'',url.replace('/logs/access?format=json',''));
}

async function load(){
  const url=buildUrl();
  const res=await fetch(url);
  if(!res.ok){ qs('tbody').innerHTML=''; qs('empty').textContent='Error: '+res.status; qs('empty').style.display='block'; return; }
  const data=await res.json();
  render(data);
  syncUrl();
}

function render(data){
  const tbody=qs('tbody'), empty=qs('empty'), meta=qs('meta');
  meta.textContent=data.length+' entries';
  if(!data.length){ tbody.innerHTML=''; empty.style.display='block'; return; }
  empty.style.display='none';
  tbody.innerHTML=data.map(e=>{
    const d=new Date(e.ts);
    const time=d.toLocaleString('sv').replace('T',' ');
    const sc=statusClass(e.status);
    const latCls=e.latencyMs>1000?' lat-slow':'';
    const lat=e.latencyMs!=null?(e.latencyMs>=1000?(e.latencyMs/1000).toFixed(1)+'s':e.latencyMs+'ms'):'-';
    return \`<tr>
      <td>\${time}</td>
      <td>\${e.method??'-'}</td>
      <td class="path" title="\${e.path??''}">\${e.path??'-'}</td>
      <td>\${e.github_username??'<em style="color:#999">anon</em>'}</td>
      <td><span class="\${sc}">\${e.status??'-'}</span></td>
      <td class="\${latCls}">\${lat}</td>
    </tr>\`;
  }).join('');
}

document.querySelectorAll('th[data-col]').forEach(th=>{
  th.addEventListener('click',()=>{
    const col=th.dataset.col;
    if(sortCol===col) sortOrder=sortOrder==='desc'?'asc':'desc';
    else{ sortCol=col; sortOrder='desc'; }
    document.querySelectorAll('th[data-col]').forEach(h=>h.className='');
    th.className=sortOrder;
    load();
  });
});

// Init sort indicator
document.querySelector('th[data-col="ts"]').className='desc';

// Restore filters from URL params
const sp=new URLSearchParams(location.search);
if(sp.get('user')) qs('f-user').value=sp.get('user');
if(sp.get('method')) qs('f-method').value=sp.get('method');
if(sp.get('path')) qs('f-path').value=sp.get('path');
if(sp.get('status')) qs('f-status').value=sp.get('status');
if(sp.get('limit')) qs('f-limit').value=sp.get('limit');
if(sp.get('sort')){ sortCol=sp.get('sort'); sortOrder=sp.get('order')||'desc'; }
if(sp.get('from')){ const d=new Date(parseInt(sp.get('from'),10)); qs('f-from').value=d.toISOString().slice(0,16); }
if(sp.get('to')){ const d=new Date(parseInt(sp.get('to'),10)); qs('f-to').value=d.toISOString().slice(0,16); }

load();
</script>
</body>
</html>`;
}

// getUser(req) returns github_username string or null.
// Client apps: use default (req) => req.user?.github_username ?? null
// Auth app: pass custom session-based lookup.
export function makeAccessLog({
  logPath,
  getUser = (req) => req.user?.github_username ?? null,
  adminUsernames,
  maxSizeBytes = 10 * 1024 * 1024,
  maxRotations = 5,
}) {
  mkdirSync(dirname(logPath), { recursive: true });

  const middleware = (req, res) => {
    const start = Date.now();
    res.on('finish', () => {
      const latencyMs = Date.now() - start;
      const path = new URL(req.url, 'http://localhost').pathname;
      const github_username = getUser(req);
      const ip = (req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? null);
      const entry = { ts: Date.now(), method: req.method, path, github_username, status: res.statusCode, latencyMs, ip };
      console.log(`${new Date(entry.ts).toISOString()} ${entry.method} ${path} ${entry.status} ${latencyMs}ms ${github_username ?? '-'}`);
      try {
        appendFileSync(logPath, JSON.stringify(entry) + '\n');
        if (statSync(logPath).size >= maxSizeBytes) rotate(logPath, maxRotations);
      } catch (err) {
        console.error('access log write error:', err);
      }
    });
  };

  const handler = async (req, res) => {
    const github_username = getUser(req);
    if (!github_username) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Unauthorized' }));
    }
    if (!adminUsernames.has(github_username)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Forbidden' }));
    }

    const url = new URL(req.url, 'http://localhost');
    const params = Object.fromEntries(url.searchParams);
    const wantsJson = params.format === 'json' || (req.headers.accept ?? '').includes('application/json');

    if (wantsJson) {
      try {
        const entries = await readEntries(logPath, maxRotations);
        const result = filterAndSort(entries, params);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Failed to read logs' }));
      }
    } else {
      const appName = logPath.split('/').find(seg => seg.endsWith('-data'))?.replace('-data', '') ?? 'App';
      const html = buildHtml(appName.charAt(0).toUpperCase() + appName.slice(1));
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(html);
    }
  };

  return { middleware, handler };
}
