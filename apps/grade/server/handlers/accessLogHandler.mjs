import { mkdirSync, appendFileSync, readFileSync, writeFileSync, renameSync } from 'fs';
import { dirname } from 'path';

const TTL = 7 * 24 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export class AccessLogHandler {
  constructor({ logPath, adminUsernames }) {
    this._path = logPath;
    this._adminUsernames = adminUsernames;
    mkdirSync(dirname(this._path), { recursive: true });
  }

  startPurger() {
    this._purge();
    setInterval(() => this._purge(), MS_PER_DAY).unref();
  }

  middleware() {
    return (req, res) => {
      res.on('finish', () => {
        const path = new URL(req.url, 'http://localhost').pathname;
        const github_username = req.user?.github_username ?? null;
        const line = JSON.stringify({ ts: Date.now(), method: req.method, path, github_username, status: res.statusCode });
        appendFileSync(this._path, line + '\n');
      });
    };
  }

  handle() {
    return (req, res) => {
      if (!req.user) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      if (!this._adminUsernames.has(req.user.github_username)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }
      try {
        const entries = readFileSync(this._path, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(entries));
      } catch (err) {
        if (err.code === 'ENOENT') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('[]');
          return;
        }
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Failed to read logs' }));
      }
    };
  }

  _purge() {
    try {
      const cutoff = Date.now() - TTL;
      const kept = readFileSync(this._path, 'utf8')
        .split('\n')
        .filter(line => { try { return line && JSON.parse(line).ts >= cutoff; } catch { return false; } });
      writeFileSync(this._path + '.tmp', kept.join('\n') + (kept.length ? '\n' : ''));
      renameSync(this._path + '.tmp', this._path);
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Access log purge error:', err);
    }
  }
}
