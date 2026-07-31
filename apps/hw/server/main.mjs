import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env') });

import { Router } from '../../../shared/server/router.mjs';
import { HttpServer } from '../../../shared/server/httpServer.mjs';
import { FileHandler } from '../../../shared/server/handlers/fileHandler.mjs';
import { makeAuthMiddleware } from '../../../shared/server/authMiddleware.mjs';
import { makeCourseStore } from './store/courseStore.mjs';
import { CourseHandler } from './handlers/api/courseHandler.mjs';
import { makeCanvasClient } from './canvas.mjs';
import { makeGithubClient } from './github.mjs';
import { makeAccessLog } from '../../../shared/server/accessLog.mjs';

const {
  APP_NAME = 'hw',
  PORT,
  AUTH_URL = 'https://auth.visheshk.org',
  AUTH_INTERNAL_URL = 'http://localhost:3003',
  APP_URL,
  JWT_SECRET,
  ADMIN_USERNAMES = 'vishesh-khemani',
  ACCESS_LOG,
  CORS_ORIGIN = '',
  COURSES_DB,
  CANVAS_API_URL,
  CANVAS_API_TOKEN,
  GITHUB_TOKEN,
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

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const accessLog = makeAccessLog({ logPath: resolvedAccessLogPath, adminUsernames });

const courseStore = makeCourseStore(COURSES_DB ?? `~/Documents/${APP_NAME}-data/courses.db`);
const canvasClient = CANVAS_API_URL && CANVAS_API_TOKEN
  ? makeCanvasClient({ apiUrl: CANVAS_API_URL, apiToken: CANVAS_API_TOKEN })
  : null;
const githubClient = GITHUB_TOKEN
  ? makeGithubClient({ token: GITHUB_TOKEN })
  : null;
const courseHandler = new CourseHandler({ adminUsernames, ...courseStore, canvasClient, githubClient });

courseStore.purgeOrphanedPeople();
setInterval(courseStore.purgeOrphanedPeople, MS_PER_DAY).unref();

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

router.addRoute('GET', url => url === '/logs/access', accessLog.handler);

router.addRoute('GET', url => url === '/api/courses', courseHandler.list());
router.addRoute('POST', url => url === '/api/courses', courseHandler.create());
router.addRoute('GET', url => /^\/api\/courses\/\d+$/.test(url), courseHandler.getOne());
router.addRoute('PATCH', url => /^\/api\/courses\/\d+$/.test(url), courseHandler.update());
router.addRoute('DELETE', url => /^\/api\/courses\/\d+$/.test(url), courseHandler.deleteCourse());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/people$/.test(url), courseHandler.listPeople());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/refresh-people$/.test(url), courseHandler.refreshPeople());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/people$/.test(url), courseHandler.addPerson());
router.addRoute('PATCH', url => /^\/api\/courses\/\d+\/people\/\d+$/.test(url), courseHandler.updatePerson());
router.addRoute('DELETE', url => /^\/api\/courses\/\d+\/people\/\d+$/.test(url), courseHandler.removePerson());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/repos$/.test(url), courseHandler.listRepos());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments$/.test(url), courseHandler.listAssignments());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments$/.test(url), courseHandler.createAssignment());
router.addRoute('GET', url => /^\/api\/assignments\/\d+$/.test(url), courseHandler.getAssignmentDetail());
router.addRoute('PATCH', url => /^\/api\/assignments\/\d+$/.test(url), courseHandler.patchAssignment());
router.addRoute('DELETE', url => /^\/api\/assignments\/\d+$/.test(url), courseHandler.deleteAssignment());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/accept$/.test(url), courseHandler.acceptAssignment());
router.addRoute('GET', url => /^\/api\/assignments\/\d+\/repo-info$/.test(url), courseHandler.getAssignmentRepoInfo());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/update-stale-repos$/.test(url), courseHandler.updateStaleRepos());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/lock$/.test(url), courseHandler.lockAssignment());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/unlock$/.test(url), courseHandler.unlockAssignment());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/open-solution$/.test(url), courseHandler.openSolution());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/close-solution$/.test(url), courseHandler.closeSolution());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/claim$/.test(url), courseHandler.getClaim());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/claim$/.test(url), courseHandler.postClaim());
router.addRoute('DELETE', url => /^\/api\/courses\/\d+\/claim$/.test(url), courseHandler.deleteClaim());

router.addRoute('GET', () => true, fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
