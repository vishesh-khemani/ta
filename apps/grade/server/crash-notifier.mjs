import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { config } from 'dotenv';

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../.env') });

const { APP_NAME = 'app', NOTIFY_PHONE } = process.env;

function notify(message) {
  try {
    execFileSync('osascript', [
      '-e',
      `tell application "Messages" to send "${message}" to buddy "${NOTIFY_PHONE}" of (1st account whose service type = iMessage)`,
    ]);
  } catch (err) {
    console.error('notify failed:', err.message);
  }
}

function getInfo() {
  try {
    const list = JSON.parse(execFileSync('pm2', ['jlist'], { encoding: 'utf8' }));
    const proc = list.find(p => p.name === APP_NAME);
    if (!proc) return null;
    return { uptime: proc.pm2_env.pm_uptime, status: proc.pm2_env.status };
  } catch {
    return null;
  }
}

let lastInfo = getInfo();

if (!lastInfo) {
  notify(`[${APP_NAME}] process not found in pm2 at startup`);
} else if (lastInfo.status !== 'online') {
  notify(`[${APP_NAME}] server is ${lastInfo.status} at startup`);
}

setInterval(() => {
  const current = getInfo();

  if (!current) {
    if (lastInfo) notify(`[${APP_NAME}] process not found in pm2`);
    lastInfo = current;
    return;
  }

  if (lastInfo) {
    if (current.uptime !== lastInfo.uptime) {
      notify(`[${APP_NAME}] server restarted at ${new Date().toISOString()}`);
    } else if (current.status !== lastInfo.status && current.status !== 'online') {
      notify(`[${APP_NAME}] server status changed to ${current.status}`);
    }
  }

  lastInfo = current;
}, 30_000);
