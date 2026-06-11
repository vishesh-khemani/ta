import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync, appendFileSync, readFileSync, writeFileSync, renameSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env') });

import { Router } from './router.mjs';
import { HttpServer } from './httpServer.mjs';
import { FileHandler } from './handlers/fileHandler.mjs';
import { makeAuthMiddleware } from './authMiddleware.mjs';

const {
  APP_NAME = 'app',
  PORT = '4999',
  AUTH_URL = 'https://auth.visheshk.org',
  APP_URL,
  JWT_SECRET,
  ADMIN_USERNAMES = '',
  ACCESS_LOG,
  CORS_ORIGIN = '',
} = process.env;

if (!JWT_SECRET) throw new Error('JWT_SECRET is required');
if (!APP_URL) throw new Error('APP_URL is required');

const adminUsernames = new Set(
  ADMIN_USERNAMES.split(',').map(s => s.trim()).filter(Boolean)
);

const resolvedAccessLogPath = (() => {
  const p = ACCESS_LOG ?? `~/Documents/${APP_NAME}-data/access.log`;
  return p.startsWith('~/') ? resolve(process.env.HOME ?? '~', p.slice(2)) : resolve(p);
})();
mkdirSync(dirname(resolvedAccessLogPath), { recursive: true });

const ACCESS_LOG_TTL = 7 * 24 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function purgeOldAccessLogs() {
  try {
    const cutoff = Date.now() - ACCESS_LOG_TTL;
    const kept = readFileSync(resolvedAccessLogPath, 'utf8')
      .split('\n')
      .filter(line => { try { return line && JSON.parse(line).ts >= cutoff; } catch { return false; } });
    writeFileSync(resolvedAccessLogPath + '.tmp', kept.join('\n') + (kept.length ? '\n' : ''));
    renameSync(resolvedAccessLogPath + '.tmp', resolvedAccessLogPath);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Access log purge error:', err);
  }
}

purgeOldAccessLogs();
setInterval(purgeOldAccessLogs, MS_PER_DAY).unref();

const fileHandler = new FileHandler();
const authMiddleware = makeAuthMiddleware({
  authUrl: AUTH_URL,
  appUrl: APP_URL,
  jwtSecret: JWT_SECRET,
  cookieName: `${APP_NAME}_token`,
});

const router = new Router();

router.addGlobal((req, res) => {
  res.on('finish', () => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const github_username = req.user?.github_username ?? null;
    const line = JSON.stringify({ ts: Date.now(), method: req.method, path, github_username, status: res.statusCode });
    appendFileSync(resolvedAccessLogPath, line + '\n');
  });
});

router.addGlobal((req) => { console.log(`${req.method} ${req.url}`); });

const corsOrigins = new Set(CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean));
if (corsOrigins.size > 0) {
  router.addGlobal((req, res) => {
    const origin = req.headers.origin ?? '';
    if (corsOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return true;
    }
    return false;
  });
}

router.addGlobal(authMiddleware);

router.addRoute('GET', url => url === '/api/me', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ...req.user, isAdmin: adminUsernames.has(req.user.github_username) }));
});

router.addRoute('GET', url => url === '/logs/access', (req, res) => {
  if (!req.user) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
  if (!adminUsernames.has(req.user.github_username)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Forbidden' })); return; }
  try {
    const entries = readFileSync(resolvedAccessLogPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(entries));
  } catch (err) {
    if (err.code === 'ENOENT') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('[]'); return; }
    res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Failed to read logs' }));
  }
});

router.addRoute('GET', () => true, fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
