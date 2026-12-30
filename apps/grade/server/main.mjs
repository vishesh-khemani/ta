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
import { makeGraderAccess } from './graderAccess.mjs';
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
});

const access = makeGraderAccess({ hwUrl: HW_INTERNAL_URL, cookiePat, adminUsernames });
const hwHandler = new HwHandler({ hwUrl: HW_INTERNAL_URL, cookiePat, access });

const cloneStore = makeCloneStore(`~/Documents/${APP_NAME}-data/grade.db`);
const testStore = makeTestStore(`~/Documents/${APP_NAME}-data/grade.db`);
const commentStore = makeCommentStore(`~/Documents/${APP_NAME}-data/grade.db`);

const testHandler = new TestHandler({
  reposDir: resolvePath(REPOS_DIR ?? `~/Documents/${APP_NAME}-data/repos`),
  cookiePat,
  testStore,
  cloneStore,
});

const cloneHandler = new CloneHandler({
  hwUrl: HW_INTERNAL_URL,
  githubToken: GITHUB_TOKEN,
  reposDir: resolvePath(REPOS_DIR ?? `~/Documents/${APP_NAME}-data/repos`),
  cookiePat,
  cloneStore,
});

const commentHandler = new CommentHandler({ cookiePat, commentStore, cloneStore });
const feedbackHandler = new FeedbackHandler({ hwUrl: HW_INTERNAL_URL, githubToken: GITHUB_TOKEN, cookiePat, commentStore });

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

router.addRoute('GET', url => url === '/api/me', async (req, res) => {
  const { isAdmin, canGrade } = await access.describe(req);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ...req.user, isAdmin, canGrade }));
});

const hwHandle = hwHandler.handle();
router.addRoute('GET', url => url === '/api/courses', access.anyCourse(hwHandle));
router.addRoute('GET', url => /^\/api\/courses\/\d+$/.test(url), access.course(hwHandle));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments$/.test(url), access.course(hwHandle));
router.addRoute('GET', url => /^\/api\/assignments\/\d+$/.test(url), access.anyCourse(hwHandle)); // hw enforces the per-course check
// Workspace edit activity (hw checks the grader's course).
router.addRoute('GET', url => /^\/api\/assignments\/\d+\/activity(-summary)?$/.test(url), access.anyCourse(hwHandle));

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/clone$/.test(url), access.course(cloneHandler.count()));
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/clone$/.test(url), access.course(cloneHandler.handle()));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/tree$/.test(url), access.course(cloneHandler.tree()));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/file$/.test(url), access.course(cloneHandler.file()));
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/clone$/.test(url), access.course(cloneHandler.cloneOne()));

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/tests$/.test(url), access.course(testHandler.list()));
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/tests\/run$/.test(url), access.course(testHandler.run()));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/tests$/.test(url), access.course(testHandler.getOne()));
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/tests\/run$/.test(url), access.course(testHandler.runOne()));

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/file-points$/.test(url), access.course(commentHandler.listFilePoints()));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/editable-files$/.test(url), commentHandler.listEditableFiles()); // any logged-in user (hw workspace)
router.addRoute('PUT', url => /^\/api\/courses\/\d+\/assignments\/\d+\/file-points$/.test(url), access.course(commentHandler.setFilePoints()));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/scores$/.test(url), access.course(commentHandler.scores()));
router.addRoute('DELETE', url => /^\/api\/courses\/\d+\/assignments\/\d+\/grading-data$/.test(url), access.admin(commentHandler.deleteAssignmentData()));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/feedback$/.test(url), access.course(feedbackHandler.list()));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/feedback$/.test(url), access.course(feedbackHandler.getStatus()));
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/feedback$/.test(url), access.course(feedbackHandler.pushFeedback()));

router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/comments$/.test(url), access.course(commentHandler.listCommentsByAssignment()));
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/comments$/.test(url), access.course(commentHandler.list()));
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/comments$/.test(url), access.course(commentHandler.create()));
router.addRoute('PATCH', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/comments\/\d+$/.test(url), access.course(commentHandler.update()));
router.addRoute('DELETE', url => /^\/api\/courses\/\d+\/assignments\/\d+\/repos\/[\w.-]+\/comments\/\d+$/.test(url), access.course(commentHandler.remove()));

router.addRoute('GET', () => true, fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
