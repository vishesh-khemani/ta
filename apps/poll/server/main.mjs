import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env') });

import { Router } from '../../../shared/server/router.mjs';
import { HttpServer } from '../../../shared/server/httpServer.mjs';
import { FileHandler } from '../../../shared/server/handlers/fileHandler.mjs';
import { makeAuthMiddleware, getTokenFromCookie } from '../../../shared/server/authMiddleware.mjs';
import { ConfigHandler } from './handlers/api/configHandler.mjs';
import { PollQuestionHandler } from './handlers/api/pollQuestionHandler.mjs';
import { PollSessionHandler, generateCode } from './handlers/api/pollSessionHandler.mjs';
import { SubmissionHandler } from './handlers/api/submissionHandler.mjs';
import { EngagementHandler } from './handlers/api/engagementHandler.mjs';
import { ManualEngagementHandler } from './handlers/api/manualEngagementHandler.mjs';
import { getLiveQuestion, setLiveQuestion } from './store/questionStore.mjs';
import { getSession, startSession, endSession } from './store/sessionStore.mjs';
import { getSubmissions, addSubmission, clearSubmissions } from './store/submissionStore.mjs';
import { makeEngagementStore } from './store/engagementStore.mjs';
import { makeAccessLog } from '../../../shared/server/accessLog.mjs';

const {
  APP_NAME = 'poll',
  PORT,
  AUTH_URL = 'https://auth.visheshk.org',
  AUTH_INTERNAL_URL = 'http://localhost:3003',
  APP_URL,
  CODE_INTERNAL_URL = 'http://localhost:3005',
  HW_INTERNAL_URL = 'http://localhost:3006',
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

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const accessLog = makeAccessLog({ logPath: resolvedAccessLogPath, adminUsernames });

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
  clearLiveQuestion: () => { setLiveQuestion(null); clearSubmissions(); },
  adminUsernames,
});
const pollQuestionHandler = new PollQuestionHandler({ getLiveQuestion, setLiveQuestion: setLiveQuestionAndResetTimer, adminUsernames, getSession, startSession: () => startSessionAndResetTimer({ code: generateCode(), started_at: new Date().toISOString() }), clearSubmissions });
const submissionHandler = new SubmissionHandler({ getSubmissions, addSubmission, getLiveQuestion, getSession, adminUsernames, logEngagement: engagementStore.logEvent });
const engagementHandler = new EngagementHandler({ queryEvents: engagementStore.queryEvents, adminUsernames });
const manualEngagementHandler = new ManualEngagementHandler({ logEvent: engagementStore.logEvent, adminUsernames });
const fileHandler = new FileHandler({
  publicDir: resolve(__dirname, '../public'),
  sharedPublicDir: resolve(__dirname, '../../../shared/client'),
});

const router = new Router();
const cookieName = `${APP_NAME}_token`;
router.addGlobal(makeAuthMiddleware({ authUrl: AUTH_URL, authInternalUrl: AUTH_INTERNAL_URL ?? AUTH_URL, appUrl: APP_URL, jwtSecret: JWT_SECRET, cookieName, publicPathPrefixes: ['/common.css', '/user.js'] }));
router.addGlobal(accessLog.middleware);
const SLIDES_ORIGIN = 'https://vishesh-khemani.github.io';

router.addGlobal((req, res) => {
  const pathname = req.url.split('?')[0];
  const acao = pathname === '/api/poll/question' ? SLIDES_ORIGIN : '*';
  res.setHeader('Access-Control-Allow-Origin', acao);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Security-Policy', `frame-ancestors ${SLIDES_ORIGIN}`);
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
router.addRoute('DELETE', url => url === '/api/poll/question', pollQuestionHandler.handleDelete());
router.addRoute('GET', url => url === '/api/poll/submission', submissionHandler.handleGet());
router.addRoute('POST', url => url === '/api/poll/submission', submissionHandler.handlePost());
router.addRoute('GET', url => url === '/api/poll/stats', engagementHandler.handle());
router.addRoute('POST', url => url === '/api/poll/engagement/manual', manualEngagementHandler.handle());
router.addRoute('GET', url => url === '/api/hw/courses' || /^\/api\/hw\/courses\/\d+\/people$/.test(url), async (req, res) => {
  if (!req.user) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'unauthorized' }));
  }
  if (!HW_INTERNAL_URL) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'hw service not configured' }));
  }
  const hwPath = req.url.replace(/^\/api\/hw/, '/api');
  const token = getTokenFromCookie(req, cookieName);
  try {
    const upstream = await fetch(`${HW_INTERNAL_URL}${hwPath}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    const data = await upstream.json();
    res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  } catch {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'hw service unreachable' }));
  }
});
router.addRoute('GET', url => url === '/logs/access', accessLog.handler);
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
