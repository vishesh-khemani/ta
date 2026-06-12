import { mkdirSync, appendFileSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';

const LOG_TTL = 7 * 24 * 60 * 60 * 1000;

function purge(logPath) {
  try {
    const cutoff = Date.now() - LOG_TTL;
    const kept = readFileSync(logPath, 'utf8')
      .split('\n')
      .filter(line => { try { return line && JSON.parse(line).ts >= cutoff; } catch { return false; } });
    writeFileSync(logPath + '.tmp', kept.join('\n') + (kept.length ? '\n' : ''));
    renameSync(logPath + '.tmp', logPath);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Log purge error:', err);
  }
}

// getUser(req) must return a github_username string or null.
// For client apps: (req) => req.user?.github_username ?? null
// For the auth app: (req) => sessionState.getUserSession(parseSessionCookie(req))
export function makeAccessLog({ logPath, getUser, adminUsernames }) {
  mkdirSync(dirname(logPath), { recursive: true });
  purge(logPath);
  setInterval(() => purge(logPath), 24 * 60 * 60 * 1000).unref();

  const middleware = (req, res) => {
    const github_username = getUser(req);
    res.on('finish', () => {
      const path = new URL(req.url, 'http://localhost').pathname;
      appendFileSync(logPath, JSON.stringify({ ts: Date.now(), method: req.method, path, github_username, status: res.statusCode }) + '\n');
    });
  };

  const handler = (req, res) => {
    const github_username = getUser(req);
    if (!github_username) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Unauthorized' }));
    }
    if (!adminUsernames.has(github_username)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Forbidden' }));
    }
    try {
      const entries = readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(entries));
    } catch (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('[]');
      }
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed to read logs' }));
    }
  };

  return { middleware, handler };
}
