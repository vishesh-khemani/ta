import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env') });

import { Router } from '../../../shared/server/router.mjs';
import { HttpServer } from '../../../shared/server/httpServer.mjs';
import { FileHandler } from '../../../shared/server/handlers/fileHandler.mjs';
import { RunHandler } from './handlers/api/runHandler.mjs';
import { UsageHandler } from './handlers/api/usageHandler.mjs';
import { run } from './runner.mjs';
import { makeAuthMiddleware } from '../../../shared/server/authMiddleware.mjs';
import { makeUsageStore } from './store/usageStore.mjs';
import { makeAccessLog } from '../../../shared/server/accessLog.mjs';

const {
  PORT = '4005',
  AUTH_URL = 'https://auth.visheshk.org',
  AUTH_INTERNAL_URL = 'http://localhost:3003',
  APP_URL,
  JWT_SECRET,
  ADMIN_USERNAMES = 'vishesh-khemani',
  USAGE_LOG,
  USAGE_LOG_MAX_AGE_DAYS = '90',
  ACCESS_LOG,
  CORS_ORIGIN = 'https://vishesh-khemani.github.io',
} = process.env;

if (!JWT_SECRET) throw new Error('JWT_SECRET is required');
if (!APP_URL) throw new Error('APP_URL is required');

const adminUsernames = new Set(
  ADMIN_USERNAMES.split(',').map(s => s.trim()).filter(Boolean)
);

const resolvedAccessLogPath = (() => {
  const p = ACCESS_LOG ?? '~/Documents/code-data/access.log';
  return p.startsWith('~/') ? resolve(process.env.HOME ?? '~', p.slice(2)) : resolve(p);
})();

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const accessLog = makeAccessLog({ logPath: resolvedAccessLogPath, adminUsernames });

const usageStore = makeUsageStore(USAGE_LOG);
const maxAgeDays = parseInt(USAGE_LOG_MAX_AGE_DAYS, 10);

function pruneUsage() {
  const cutoff = new Date(Date.now() - maxAgeDays * MS_PER_DAY).toISOString();
  usageStore.pruneOlderThan(cutoff).catch(err => console.error('usage prune failed:', err));
}

pruneUsage();
setInterval(pruneUsage, MS_PER_DAY).unref();

const runHandler = new RunHandler({ run, logUsage: usageStore.logEvent });
const usageHandler = new UsageHandler({ queryEvents: usageStore.queryEvents, adminUsernames });
const fileHandler = new FileHandler({
  publicDir:       resolve(__dirname, '../public'),
  sharedPublicDir: resolve(__dirname, '../../../shared/client'),
});
const authMiddleware = makeAuthMiddleware({ authUrl: AUTH_URL, authInternalUrl: AUTH_INTERNAL_URL ?? AUTH_URL, appUrl: APP_URL, jwtSecret: JWT_SECRET });

const router = new Router();
router.addGlobal(accessLog.middleware);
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
router.addRoute('POST', url => url === '/api/run', runHandler.handle());
router.addRoute('GET', url => url === '/api/usage', usageHandler.handle());
router.addRoute('GET', url => url === '/api/me', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ...req.user, isAdmin: adminUsernames.has(req.user.github_username) }));
});
router.addRoute('GET', url => url === '/logs/access', accessLog.handler);
router.addRoute('GET', () => true, fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
