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
import { makeGithubClient } from './github.mjs';
import { makeAccessLog } from '../../../shared/server/accessLog.mjs';
import { WorkspaceHandler } from './handlers/api/workspaceHandler.mjs';
import { makeWorkspaceStore } from './store/workspaceStore.mjs';
import { makeGradeClient } from './gradeClient.mjs';
import { makeWorkspaceRunners } from './workspaceTests.mjs';
import { makePrFeedback } from './prFeedback.mjs';
import { makeCanvasClient } from './canvasClient.mjs';
import { GradesHandler } from './handlers/api/gradesHandler.mjs';
import { ActivityHandler } from './handlers/api/activityHandler.mjs';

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
  GITHUB_TOKEN,
  GRADE_INTERNAL_URL = 'http://localhost:3007',
  GRADE_URL = 'https://grade.visheshk.org',
  HW_DATA_DIR = `~/Documents/${APP_NAME}-data`,
  HW_MAX_TEST_RUNS = '2',
  CANVAS_URL = '',
  CANVAS_TOKEN = '',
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

const accessLog = makeAccessLog({ logPath: resolvedAccessLogPath });

const courseStore = makeCourseStore(COURSES_DB ?? `~/Documents/${APP_NAME}-data/courses.db`);
const githubClient = GITHUB_TOKEN
  ? makeGithubClient({ token: GITHUB_TOKEN })
  : null;
const gradeClient = makeGradeClient({ gradeUrl: GRADE_INTERNAL_URL, jwtSecret: JWT_SECRET });
const courseHandler = new CourseHandler({
  adminUsernames, ...courseStore, githubClient,
  isAttemptEnded: (assignment_id, github_user) => !!courseStore.getAttempt({ assignment_id, github_user })?.submitted_at,
  editableFiles: gradeClient.editableFiles,
  gradeUrl: GRADE_URL.replace(/\/+$/, ''),
});

const canvasUrl = CANVAS_URL.trim().replace(/\/+$/, '') || null;
const gradesHandler = new GradesHandler({
  isAdmin: req => adminUsernames.has(req.user?.github_username),
  getCourse: courseStore.getCourse,
  getGradeSettings: courseStore.getGradeSettings,
  setGpaThresholds: courseStore.setGpaThresholds,
  listCourseRolesForUser: courseStore.listCourseRolesForUser,
  canvasClient: canvasUrl && CANVAS_TOKEN ? makeCanvasClient({ baseUrl: canvasUrl, token: CANVAS_TOKEN }) : null,
  canvasUrl,
});

const dataDir = HW_DATA_DIR.startsWith('~/') ? resolve(process.env.HOME ?? '~', HW_DATA_DIR.slice(2)) : resolve(HW_DATA_DIR);
const githubUrl = (org, repo, { auth }) => auth && GITHUB_TOKEN
  ? `https://x-access-token:${GITHUB_TOKEN}@github.com/${org}/${repo}`
  : `https://github.com/${org}/${repo}`;
const authorEmails = new Map();
const workspaceStore = makeWorkspaceStore(COURSES_DB ?? `${dataDir}/courses.db`);
const workspaceHandler = new WorkspaceHandler({
  getAssignmentWithCourse: courseStore.getAssignmentWithCourse,
  getAcceptance: courseStore.getAcceptance,
  isAdmin: req => adminUsernames.has(req.user?.github_username),
  workspaceStore,
  workspacesDir: resolve(dataDir, 'workspaces'),
  remoteUrl: githubUrl,
  secret: GITHUB_TOKEN ?? null,
  editableFiles: gradeClient.editableFiles,
  // GitHub's noreply address links the commit to the student's account.
  authorEmail: async (login) => {
    if (!authorEmails.has(login)) {
      const { id } = githubClient ? await githubClient.getUser(login) : {};
      authorEmails.set(login, id ? `${id}+${login}@users.noreply.github.com` : `${login}@users.noreply.github.com`);
    }
    return authorEmails.get(login);
  },
  ...makeWorkspaceRunners({ templateUrl: githubUrl }),
  listFeedback: githubClient ? makePrFeedback(githubClient) : null,
  maxConcurrentRuns: parseInt(HW_MAX_TEST_RUNS, 10) || 2,
  attempts: {
    get: courseStore.getAttempt,
    start: courseStore.startAttempt,
    override: courseStore.getTimeOverride,
    submit: courseStore.submitAttempt,
    fail: courseStore.failAttemptSubmit,
    listDue: courseStore.listDueAttempts,
  },
  onAttemptEnded: (assignmentId, githubUser) => courseHandler.grantAccessAfterAttempt(assignmentId, githubUser),
});

// Timed assignments: commit each student's work once their time is up.
const ATTEMPT_SWEEP_INTERVAL_MS = 30 * 1000;
let attemptSweepRunning = false;
async function sweepDueAttempts() {
  if (attemptSweepRunning) return;
  attemptSweepRunning = true;
  try {
    for (const r of await workspaceHandler.submitDueAttempts()) {
      if (r.error) console.error(`[attempts] assignment ${r.assignment_id}: ${r.github_user}: ${r.error}`);
      else console.log(`[attempts] assignment ${r.assignment_id}: submitted ${r.github_user}`);
    }
  } catch (err) {
    console.error(`[attempts] sweep failed: ${err.message}`);
  } finally {
    attemptSweepRunning = false;
  }
}
setInterval(sweepDueAttempts, ATTEMPT_SWEEP_INTERVAL_MS).unref();

const activityHandler = new ActivityHandler({
  getAssignment: courseStore.getAssignment,
  canGrade: (req, courseId) => courseHandler.canGrade(req, courseId),
  workspaceStore,
});

courseStore.purgeOrphanedPeople();
setInterval(courseStore.purgeOrphanedPeople, MS_PER_DAY).unref();

// GitHub collaborator invitations expire after 7 days. Periodically replace
// expired ones so students who were slow to accept aren't locked out.
const INVITE_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;
async function sweepExpiredInvites() {
  try {
    for (const { assignment_id, resent, failed } of await courseHandler.resendExpiredInvites()) {
      if (resent.length) console.log(`[invites] assignment ${assignment_id}: re-invited ${resent.map(r => r.github_user).join(', ')}`);
      for (const f of failed) console.error(`[invites] assignment ${assignment_id}: ${f.github_user || '(all)'}: ${f.error}`);
    }
  } catch (err) {
    console.error(`[invites] sweep failed: ${err.message}`);
  }
}
if (githubClient) {
  setTimeout(sweepExpiredInvites, 60 * 1000).unref();
  setInterval(sweepExpiredInvites, INVITE_SWEEP_INTERVAL_MS).unref();
}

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

router.addRoute('GET', url => url === '/api/grader-courses', courseHandler.graderCourses());
router.addRoute('GET', url => url === '/api/courses', courseHandler.list());
router.addRoute('POST', url => url === '/api/courses', courseHandler.create());
router.addRoute('GET', url => /^\/api\/courses\/\d+$/.test(url), courseHandler.getOne());
router.addRoute('PATCH', url => /^\/api\/courses\/\d+$/.test(url), courseHandler.update());
router.addRoute('DELETE', url => /^\/api\/courses\/\d+$/.test(url), courseHandler.deleteCourse());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/archive$/.test(url), courseHandler.archiveCourse());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/unarchive$/.test(url), courseHandler.unarchiveCourse());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/people$/.test(url), courseHandler.listPeople());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/org-policy$/.test(url), courseHandler.getOrgPolicy());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/people$/.test(url), courseHandler.addPerson());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/people\/bulk$/.test(url), courseHandler.bulkAddPeople());
router.addRoute('DELETE', url => /^\/api\/courses\/\d+\/people\/\d+$/.test(url), courseHandler.removePerson());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/repos$/.test(url), courseHandler.listRepos());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/grades$/.test(url), gradesHandler.grades());
router.addRoute('PUT', url => /^\/api\/courses\/\d+\/grade-settings$/.test(url), gradesHandler.saveSettings());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/my-grades$/.test(url), gradesHandler.myGrades());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/canvas-github-column$/.test(url), gradesHandler.createGithubColumn());
router.addRoute('GET', url => /^\/api\/courses\/\d+\/assignments$/.test(url), courseHandler.listAssignments());
router.addRoute('POST', url => /^\/api\/courses\/\d+\/assignments$/.test(url), courseHandler.createAssignment());
router.addRoute('GET', url => /^\/api\/assignments\/\d+$/.test(url), courseHandler.getAssignmentDetail());
router.addRoute('PATCH', url => /^\/api\/assignments\/\d+$/.test(url), courseHandler.patchAssignment());
router.addRoute('DELETE', url => /^\/api\/assignments\/\d+$/.test(url), courseHandler.deleteAssignment());
router.addRoute('PUT', url => /^\/api\/assignments\/\d+\/settings$/.test(url), courseHandler.assignmentSettings());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/accept$/.test(url), courseHandler.acceptAssignment());
router.addRoute('GET', url => /^\/api\/assignments\/\d+\/repo-info$/.test(url), courseHandler.getAssignmentRepoInfo());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/update-stale-repos$/.test(url), courseHandler.updateStaleRepos());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/resend-invites$/.test(url), courseHandler.resendInvites());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/lock$/.test(url), courseHandler.lockAssignment());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/unlock$/.test(url), courseHandler.unlockAssignment());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/open-solution$/.test(url), courseHandler.openSolution());
router.addRoute('POST', url => /^\/api\/assignments\/\d+\/close-solution$/.test(url), courseHandler.closeSolution());
router.addRoute('GET', url => /^\/api\/assignments\/\d+\/attempts$/.test(url), courseHandler.listAttemptsRoute());
router.addRoute('PUT|DELETE', url => /^\/api\/assignments\/\d+\/overrides\/[A-Za-z0-9-]+$/.test(url), courseHandler.timeOverride());
router.addRoute('GET', url => /^\/api\/assignments\/\d+\/activity$/.test(url), activityHandler.student());
router.addRoute('GET', url => /^\/api\/assignments\/\d+\/activity-summary$/.test(url), activityHandler.summary());

const ws = suffix => url => new RegExp(`^/api/assignments/\\d+/workspace${suffix}$`).test(url);
router.addRoute('GET', ws(''), workspaceHandler.status());
router.addRoute('POST', ws('/clone'), workspaceHandler.clone());
router.addRoute('POST', ws('/pull'), workspaceHandler.pull());
router.addRoute('GET', ws('/tree'), workspaceHandler.tree());
router.addRoute('GET', ws('/file'), workspaceHandler.file());
router.addRoute('PUT', ws('/file'), workspaceHandler.saveFile());
router.addRoute('POST', ws('/discard'), workspaceHandler.discard());
router.addRoute('GET', ws('/tests'), workspaceHandler.listTests());
router.addRoute('POST', ws('/tests/run'), workspaceHandler.runTests());
router.addRoute('POST', ws('/run'), workspaceHandler.runProgram());
router.addRoute('POST', ws('/commit'), workspaceHandler.commit());
router.addRoute('GET', ws('/solution-file'), workspaceHandler.solutionFile());
router.addRoute('GET', ws('/feedback'), workspaceHandler.feedback());
router.addRoute('GET', ws('/commits'), workspaceHandler.commits());
router.addRoute('GET', ws('/diff'), workspaceHandler.diff());
router.addRoute('GET', ws('/base-file'), workspaceHandler.baseFile());
router.addRoute('POST', ws('/activity'), workspaceHandler.activity());
router.addRoute('POST', ws('/start'), workspaceHandler.start());
router.addRoute('POST', ws('/submit'), workspaceHandler.submit());

router.addRoute('GET', () => true, fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
