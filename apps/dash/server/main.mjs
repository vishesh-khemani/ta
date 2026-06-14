import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env') });

import { Router } from '../../../shared/server/router.mjs';
import { HttpServer } from '../../../shared/server/httpServer.mjs';
import { FileHandler } from '../../../shared/server/handlers/fileHandler.mjs';
import { makeAuthMiddleware } from '../../../shared/server/authMiddleware.mjs';
import { MetricsHandler } from './handlers/api/metricsHandler.mjs';

const {
  APP_NAME = 'dash',
  PORT,
  AUTH_URL = 'https://auth.visheshk.org',
  AUTH_INTERNAL_URL = 'http://localhost:3003',
  APP_URL,
  ADMIN_USERNAMES = 'vishesh-khemani',
  JWT_SECRET,
  AUTH_LOG = '~/Documents/auth-data/auth.access.log',
  POLL_LOG = '~/Documents/poll-data/access.log',
  CODE_LOG = '~/Documents/code-data/access.log',
  HW_LOG = '~/Documents/hw-data/access.log',
  GRADE_LOG = '~/Documents/grade-data/access.log',
  POLL_URL = 'https://poll-v2.visheshk.org',
  CODE_URL = 'https://code.visheshk.org',
  HW_URL = 'https://hw.visheshk.org',
  GRADE_URL = 'https://grade.visheshk.org',
} = process.env;

if (!JWT_SECRET) throw new Error('JWT_SECRET is required');
if (!APP_URL) throw new Error('APP_URL is required');

const adminUsernames = new Set(
  ADMIN_USERNAMES.split(',').map(s => s.trim()).filter(Boolean)
);

function resolvePath(raw) {
  return raw.startsWith('~/') ? resolve(process.env.HOME ?? '~', raw.slice(2)) : resolve(raw);
}

const logPaths = {
  auth: resolvePath(AUTH_LOG),
  poll: resolvePath(POLL_LOG),
  code: resolvePath(CODE_LOG),
  hw: resolvePath(HW_LOG),
  grade: resolvePath(GRADE_LOG),
};

const metricsHandler = new MetricsHandler({ logPaths, adminUsernames });
const fileHandler = new FileHandler({
  publicDir: resolve(__dirname, '../public'),
  sharedPublicDir: resolve(__dirname, '../../../shared/client'),
});

const router = new Router();
const cookieName = `${APP_NAME}_token`;
router.addGlobal(makeAuthMiddleware({ authUrl: AUTH_URL, authInternalUrl: AUTH_INTERNAL_URL ?? AUTH_URL, appUrl: APP_URL, jwtSecret: JWT_SECRET, cookieName, publicPathPrefixes: ['/common.css'] }));

router.addRoute('GET', url => url === '/api/me', (req, res) => {
  if (!req.user) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ...req.user, isAdmin: adminUsernames.size === 0 || adminUsernames.has(req.user.github_username) }));
});

const ALL_APPS = [
  { name: 'poll', url: POLL_URL, description: 'Live polling', adminOnly: false },
  { name: 'code', url: CODE_URL, description: 'Code runner', adminOnly: false },
  { name: 'hw', url: HW_URL, description: 'Homework', adminOnly: false },
  { name: 'grade', url: GRADE_URL, description: 'Grading', adminOnly: true },
  { name: 'metrics', url: '/dash.html', description: 'Metrics dashboard', adminOnly: true },
];

router.addRoute('GET', url => url === '/api/apps', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(ALL_APPS));
});

router.addRoute('GET', url => url === '/api/metrics', metricsHandler.handle());
router.addRoute('GET', () => true, fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
