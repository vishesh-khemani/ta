import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env') });

import { DB } from './state/database/db.mjs';
import { SessionState } from './state/sessions/sessionState.mjs';
import { UsersState } from './state/users/usersState.mjs';
import { Router } from '../../../shared/server/router.mjs';
import { HttpServer } from '../../../shared/server/httpServer.mjs';
import { AuthHandler } from './handlers/api/auth/authHandler.mjs';
import { FileHandler } from '../../../shared/server/handlers/fileHandler.mjs';
import { makeAccessLog } from '../../../shared/server/accessLog.mjs';

const {
  GH_CLIENT_ID,
  GH_CLIENT_SECRET,
  JWT_SECRET,
  PORT,
  DB_PATH = '~/Documents/auth-data/auth.db',
  ADMIN_USERNAMES = 'vishesh-khemani',
} = process.env;

if (!GH_CLIENT_ID || !GH_CLIENT_SECRET || !JWT_SECRET) {
  console.error('Missing required env vars: GH_CLIENT_ID, GH_CLIENT_SECRET, JWT_SECRET');
  process.exit(1);
}

const resolvedDbPath = DB_PATH.startsWith('~')
  ? resolve(process.env.HOME ?? '~', DB_PATH.slice(2))
  : resolve(__dirname, '..', DB_PATH);
mkdirSync(dirname(resolvedDbPath), { recursive: true });

const logPath = resolvedDbPath.replace(/\.db$/, '.access.log');

const db = new DB(resolvedDbPath);
db.createTables();

const sessionState = new SessionState();
const usersState = new UsersState(db);

const reqParser = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', chunk => data += chunk);
  req.on('end', () => {
    try { resolve(data ? JSON.parse(data) : {}); }
    catch (e) { reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400 })); }
  });
  req.on('error', reject);
});

const resCreator = (statusCode, data, res) => {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
};

const adminUsernames = new Set(ADMIN_USERNAMES.split(',').map(s => s.trim()).filter(Boolean));

const accessLog = makeAccessLog({
  logPath,
  getUser: (req) => {
    const sessionId = (req.headers.cookie ?? '').match(/auth_session=([^;]+)/)?.[1] ?? null;
    return sessionId ? sessionState.getUserSession(sessionId) : null;
  },
  adminUsernames,
});

const fileHandler = new FileHandler({ publicDir: resolve(__dirname, '../public') });
const authHandler = new AuthHandler({
  sessionState,
  usersState,
  jwtSecret: JWT_SECRET,
  ghClientId: GH_CLIENT_ID,
  ghClientSecret: GH_CLIENT_SECRET,
  reqParser,
  resCreator,
  adminUsernames,
});

const router = new Router();
router.addGlobal(accessLog.middleware);
router.addGlobal((req, res) => {
  const start = Date.now();
  res.on('finish', () => console.log(`${new Date().toLocaleString('sv')} ${req.method} ${req.url} ${res.statusCode} ${Date.now() - start}ms`));
});
router.addRoute('GET|POST',       url => url.startsWith('/auth/'),     authHandler.handle());
router.addRoute('GET|POST|PATCH', url => url.startsWith('/api/auth/'), authHandler.handle());
router.addRoute('GET',            url => url === '/logs/access',       accessLog.handler);
router.addRoute('GET',            () => true,                          fileHandler.handle());

const server = new HttpServer(router);
server.listen(parseInt(PORT, 10));
