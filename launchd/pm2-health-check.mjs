import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';

const NOTIFY_PHONE = '2064592658';
const PM2_HOME = '/Users/visheshkhemani/.pm2';
const STATE_FILE = '/Users/visheshkhemani/.pm2/health-state.json';
export const MONITORED = new Set(['auth', 'code', 'dash', 'grade', 'hw', 'poll']);

function notify(msg) {
  try {
    execFileSync('osascript', ['-e',
      `tell application "Messages" to send "${msg}" to buddy "${NOTIFY_PHONE}" of (1st account whose service type = iMessage)`
    ]);
  } catch(e) { console.error('notify failed:', e.message); }
}

export function check(list, prev) {
  const notifications = [];
  const next = {};
  for (const proc of list) {
    const { name } = proc;
    if (!MONITORED.has(name)) continue;
    const status = proc.pm2_env.status;
    const uptime = proc.pm2_env.pm_uptime;
    next[name] = { status, uptime };
    const was = prev[name];
    if (!was) {
      if (status !== 'online') notifications.push(`[${name}] is ${status} (first check)`);
    } else if (was.status === 'online' && status !== 'online') {
      notifications.push(`[${name}] went ${status}`);
    } else if (was.status !== 'online' && status === 'online') {
      notifications.push(`[${name}] recovered (now online)`);
    } else if (status === 'online' && uptime !== was.uptime) {
      notifications.push(`[${name}] restarted at ${new Date().toLocaleString('sv')}`);
    }
  }
  for (const name of Object.keys(prev)) {
    if (!(name in next) && prev[name].status === 'online') {
      notifications.push(`[${name}] gone from pm2`);
    }
  }
  return { notifications, next };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let list;
  try {
    list = JSON.parse(execFileSync('pm2', ['jlist'], {
      encoding: 'utf8',
      env: { ...process.env, PM2_HOME },
    }));
  } catch(e) {
    notify('[pm2-health] failed to read pm2 jlist');
    process.exit(1);
  }

  let prev = {};
  try { prev = JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch {}

  const { notifications, next } = check(list, prev);
  for (const msg of notifications) notify(msg);
  writeFileSync(STATE_FILE, JSON.stringify(next));
}
