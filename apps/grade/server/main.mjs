import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env') });

import { Router } from './router.mjs';
import { HttpServer } from './httpServer.mjs';
import { FileHandler } from '../../../shared/server/handlers/fileHandler.mjs';
import { makeAuthMiddleware } from './authMiddleware.mjs';
import { makeAccessLog } from '../../../shared/server/accessLog.mjs';
import { HwHandler } from './handlers/hwHandler.mjs';
import { CloneHandler } from './handlers/cloneHandler.mjs';
import { TestHandler } from './handlers/testHandler.mjs';
import { CommentHandler } from './handlers/commentHandler.mjs';
import { FeedbackHandler } from './handlers/feedbackHandler.mjs';
import { CanvasHandler } from './handlers/canvasHandler.mjs';
import { makeCloneStore } from './store/cloneStore.mjs';
import { makeTestStore } from './store/testStore.mjs';
import { makeCommentStore } from './store/commentStore.mjs';

const {
  APP_NAME = 'grade',
  PORT,
  AUTH_URL = 'https://auth.visheshk.org',
  AUTH_INTERNAL_URL = 'http://localhost:3003',
  HW_INTERNAL_URL = 'http://localhost:3006',
  APP_URL,
  JWT_SECRET,
  ADMIN_USERNAMES = 'vishesh-khemani',
  ACCESS_LOG,
  CORS_ORIGIN = '',
  GITHUB_TOKEN = '',
  REPOS_DIR,
  CANVAS_API_URL = '',
  CANVAS_API_TOKEN = '',
} = process.env;

if (!JWT_SECRET) throw new Error('JWT_SECRET is required');
if (!APP_URL) throw new Error('APP_URL is required');

function resolvePath(p) {
  return p.startsWith('~/') ? resolve(process.env.HOME ?? '~', p.slice(2)) : resolve(p);
}

const adminUsernames = new Set(
  ADMIN_USERNAMES.split(',').map(s => s.trim()).filter(Boolean)
);
const cookiePat = new RegExp(`(?:^|;\\s*)${APP_NAME}_token=([^;]+)`);

const accessLog = makeAccessLog({
  logPath: resolvePath(ACCESS_LOG ?? `~/Documents/${APP_NAME}-data/access.log`),
  adminUsernames,
});

const hwHandler = new HwHandler({ hwUrl: HW_INTERNAL_URL, cookiePat, adminUsernames });

const cloneStore = makeCloneStore(`~/Documents/${APP_NAME}-data/grade.db`);
const testStore = makeTestStore(`~/Documents/${APP_NAME}-data/grade.db`);
const commentStore = makeCommentStore(`~/Documents/${APP_NAME}-data/grade.db`);

const testHandler = new TestHandler({
  reposDir: resolvePath(REPOS_DIR ?? `~/Documents/${APP_NAME}-data/repos`),
  cookiePat,
  adminUsernames,
  testStore,
  cloneStore,
});

const cloneHandler = new CloneHandler({
  hwUrl: HW_INTERNAL_URL,
  githubToken: GITHUB_TOKEN,
  reposDir: resolvePath(REPOS_DIR ?? `~/Documents/${APP_NAME}-data/repos`),
  cookiePat,
  adminUsernames,
  cloneStore,
});

const commentHandler = new CommentHandler({ cookiePat, adminUsernames, commentStore, cloneStore });
const feedbackHandler = new FeedbackHandler({ hwUrl: HW_INTERNAL_URL, githubToken: GITHUB_TOKEN, cookiePat, adminUsernames, commentStore });
const canvasHandler = new CanvasHandler({ hwUrl: HW_INTERNAL_URL, canvasApiUrl: CANVAS_API_URL, canvasApiToken: CANVAS_API_TOKEN, cookiePat, adminUsernames, commentStore, cloneStore });

const fileHandler = new FileHandler({
  publicDir:       resolve(__dirname, '../public'),
  sharedPublicDir: resolve(__dirname, '../../../shared/client'),
});

const authMiddleware = makeAuthMiddleware({
  authUrl: AUTH_URL,
  authInternalUrl: AUTH_INTERNAL_URL ?? AUTH_URL,
  appUrl: APP_URL,
  jwtSecret: JWT_SECRET,
  cookieName: `${APP_NAME}_token`,
});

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

router.addRoute('GET', url => url === '/api/me', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ...req.user, isAdmin: adminUsernames.has(req.user.github_username) }));
});

const hwHandle = hwHandler.handle();
router.addRoute('GET', url => url === '/api/courses', hwHandle);
router.addRoute('GET', url => /^\/api\/courses\/\d+$/.test(url), hwHandle);
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments$/.test(url), hwHandle);
router.addRoute('GET', url => /^\/api\/assignments\/\d+$/.test(url), hwHandle);

router.addRoute('GET', url => url === '/logs/access', accessLog.handler);

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/clone$/.test(url), cloneHandler.count());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/clone$/.test(url), cloneHandler.handle());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/tree$/.test(url), cloneHandler.tree());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/file$/.test(url), cloneHandler.file());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/clone$/.test(url), cloneHandler.cloneOne());

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/tests$/.test(url), testHandler.list());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/tests\/run$/.test(url), testHandler.run());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/tests$/.test(url), testHandler.getOne());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/tests\/run$/.test(url), testHandler.runOne());

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/file-points$/.test(url), commentHandler.listFilePoints());
router.addRoute('PUT', url => /^\/api\/courses\/\d+\/assignments\/\d+\/file-points$/.test(url), commentHandler.setFilePoints());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/scores$/.test(url), commentHandler.scores());
router.addRoute('DELETE', url => /^\/api\/courses\/\d+\/assignments\/\d+\/grading-data$/.test(url), commentHandler.deleteAssignmentData());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/feedback$/.test(url), feedbackHandler.list());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/feedback$/.test(url), feedbackHandler.getStatus());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/feedback$/.test(url), feedbackHandler.pushFeedback());

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/canvas-grades$/.test(url), canvasHandler.getSettings());
router.addRoute('PUT', url => /^\/api\/courses\/\d+\/assignments\/\d+\/canvas-grades$/.test(url), canvasHandler.putSettings());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/canvas-grades$/.test(url), canvasHandler.postScores());

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/comments$/.test(url), commentHandler.listCommentsByAssignment());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/comments$/.test(url), commentHandler.list());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/comments$/.test(url), commentHandler.create());
router.addRoute('PATCH', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/comments\/\d+$/.test(url), commentHandler.update());
router.addRoute('DELETE', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/comments\/\d+$/.test(url), commentHandler.remove());

router.addRoute('GET', () => true, fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
