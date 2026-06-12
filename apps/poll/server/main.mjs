import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync, appendFileSync, readFileSync, writeFileSync, renameSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env') });

import { Router } from '../../../shared/server/router.mjs';
import { HttpServer } from '../../../shared/server/httpServer.mjs';
import { FileHandler } from '../../../shared/server/handlers/fileHandler.mjs';
import { makeAuthMiddleware, getTokenFromCookie } from '../../../shared/server/authMiddleware.mjs';
import { ConfigHandler } from './handlers/api/configHandler.mjs';
import { PollQuestionHandler } from './handlers/api/pollQuestionHandler.mjs';
import { PollSessionHandler } from './handlers/api/pollSessionHandler.mjs';
import { SubmissionHandler } from './handlers/api/submissionHandler.mjs';
import { EngagementHandler } from './handlers/api/engagementHandler.mjs';
import { getLiveQuestion, setLiveQuestion } from './store/questionStore.mjs';
import { getSession, startSession, endSession } from './store/sessionStore.mjs';
import { getSubmissions, addSubmission, clearSubmissions } from './store/submissionStore.mjs';
import { makeEngagementStore } from './store/engagementStore.mjs';

const {
  APP_NAME = 'poll',
  PORT,
  AUTH_URL = 'https://auth.visheshk.org',
  AUTH_INTERNAL_URL = 'http://localhost:3003',
  APP_URL,
  CODE_INTERNAL_URL = 'http://localhost:3005',
  ADMIN_USERNAMES = 'vishesh-khemani',
  ENGAGEMENT_LOG = '~/Documents/poll-data/engagement.ndjson',
  ENGAGEMENT_LOG_MAX_AGE_DAYS = '15',
  ACCESS_LOG,
  SESSION_IDLE_TIMEOUT_MINUTES = '60',
  JWT_SECRET,
} = process.env;

if (!JWT_SECRET) throw new Error('JWT_SECRET is required');
if (!APP_URL) throw new Error('APP_URL is required');

const adminUsernames = new Set(
  ADMIN_USERNAMES.split(',').map(s => s.trim()).filter(Boolean)
);

const resolvedAccessLogPath = (() => {
  const p = ACCESS_LOG ?? '~/Documents/poll-data/access.log';
  return p.startsWith('~/') ? resolve(process.env.HOME ?? '~', p.slice(2)) : resolve(p);
})();
mkdirSync(dirname(resolvedAccessLogPath), { recursive: true });

const ACCESS_LOG_TTL = 7 * 24 * 60 * 60 * 1000;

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

const MS_PER_DAY = 24 * 60 * 60 * 1000;

purgeOldAccessLogs();
setInterval(purgeOldAccessLogs, MS_PER_DAY).unref();

const engagementStore = makeEngagementStore(ENGAGEMENT_LOG);
const maxAgeDays = parseInt(ENGAGEMENT_LOG_MAX_AGE_DAYS, 10);

function pruneEngagement() {
  const cutoff = new Date(Date.now() - maxAgeDays * MS_PER_DAY).toISOString();
  engagementStore.pruneOlderThan(cutoff).catch(err => console.error('engagement prune failed:', err));
}

pruneEngagement();
setInterval(pruneEngagement, MS_PER_DAY).unref();

const IDLE_MS = parseInt(SESSION_IDLE_TIMEOUT_MINUTES, 10) * 60 * 1000;
let idleTimer = null;

function clearIdleTimer() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
}

function resetIdleTimer() {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    endSession();
    setLiveQuestion(null);
    idleTimer = null;
    console.log('Session ended due to inactivity');
  }, IDLE_MS).unref();
}

function startSessionAndResetTimer(session) {
  startSession(session);
  resetIdleTimer();
}

function endSessionAndClearTimer() {
  endSession();
  clearIdleTimer();
}

function setLiveQuestionAndResetTimer(q) {
  setLiveQuestion(q);
  if (q !== null && getSession()) resetIdleTimer();
}

const configHandler = new ConfigHandler({ canRun: !!CODE_INTERNAL_URL, adminUsernames });
const pollSessionHandler = new PollSessionHandler({
  getSession,
  startSession: startSessionAndResetTimer,
  endSession: endSessionAndClearTimer,
  clearLiveQuestion: () => setLiveQuestion(null),
  adminUsernames,
});
const pollQuestionHandler = new PollQuestionHandler({ getLiveQuestion, setLiveQuestion: setLiveQuestionAndResetTimer, adminUsernames, getSession, clearSubmissions });
const submissionHandler = new SubmissionHandler({ getSubmissions, addSubmission, getLiveQuestion, getSession, adminUsernames, logEngagement: engagementStore.logEvent });
const engagementHandler = new EngagementHandler({ queryEvents: engagementStore.queryEvents, adminUsernames });
const fileHandler = new FileHandler({ publicDir: resolve(__dirname, '../public') });

const router = new Router();
const cookieName = `${APP_NAME}_token`;
router.addGlobal(makeAuthMiddleware({ authUrl: AUTH_URL, authInternalUrl: AUTH_INTERNAL_URL ?? AUTH_URL, appUrl: APP_URL, jwtSecret: JWT_SECRET, cookieName, publicPathPrefixes: ['/show/'] }));
router.addGlobal((req, res) => {
  res.on('finish', () => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const line = JSON.stringify({ ts: Date.now(), method: req.method, path, github_username: req.user?.github_username ?? null, status: res.statusCode });
    appendFileSync(resolvedAccessLogPath, line + '\n');
  });
});
router.addGlobal((req, _res) => { console.log(`${req.method} ${req.url}`); });
router.addGlobal((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return true;
  }
});
router.addRoute('GET', url => url === '/api/me', (req, res) => {
  if (!req.user) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ...req.user, isAdmin: adminUsernames.size === 0 || adminUsernames.has(req.user.github_username) }));
});

router.addRoute('GET', url => url === '/api/token', (req, res) => {
  const token = req.user ? getTokenFromCookie(req, cookieName) : null;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ token }));
});

router.addRoute('GET', url => url === '/api/config', configHandler.handle());
router.addRoute('GET', url => url === '/api/poll/session', pollSessionHandler.handleGet());
router.addRoute('POST', url => url === '/api/poll/session', pollSessionHandler.handlePost());
router.addRoute('GET', url => url === '/api/poll/question', pollQuestionHandler.handleGet());
router.addRoute('POST', url => url === '/api/poll/question', pollQuestionHandler.handlePost());
router.addRoute('GET', url => url === '/api/poll/submission', submissionHandler.handleGet());
router.addRoute('POST', url => url === '/api/poll/submission', submissionHandler.handlePost());
router.addRoute('GET', url => url === '/api/poll/stats', engagementHandler.handle());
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
router.addRoute('POST', url => url === '/api/code/run', async (req, res) => {
  if (!req.user) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }
  if (!CODE_INTERNAL_URL) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Code service not configured' }));
    return;
  }
  const token = getTokenFromCookie(req, cookieName);
  let body;
  try {
    body = await new Promise((resolve, reject) => {
      let data = '';
      req.on('data', chunk => data += chunk);
      req.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('invalid json')); } });
      req.on('error', reject);
    });
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid JSON' }));
    return;
  }
  try {
    const upstream = await fetch(`${CODE_INTERNAL_URL}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const data = await upstream.json();
    res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  } catch {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Code service unreachable' }));
  }
});
router.addRoute('GET', () => true, fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
