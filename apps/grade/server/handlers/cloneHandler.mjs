import { mkdirSync, existsSync, rmSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { startNdjson } from '../ndjson.mjs';

const execFileAsync = promisify(execFile);

export class CloneHandler {
  constructor({ hwUrl, githubToken, reposDir, cookiePat, cloneStore }) {
    this._hwUrl = hwUrl;
    this._githubToken = githubToken;
    this._reposDir = reposDir;
    this._cookiePat = cookiePat;
    this._store = cloneStore;
  }

  handle() {
    return async (req, res) => {

      if (!this._githubToken) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'GITHUB_TOKEN not configured' }));
        return;
      }

      const url = new URL(req.url, 'http://localhost');
      const [, courseId, assignmentId] = url.pathname.match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/clone$/);
      const force = url.searchParams.get('force') === 'true';
      const token = this._extractToken(req);
      const authHeader = token ? { Authorization: `Bearer ${token}` } : {};

      let course, assignments;
      try {
        const [courseRes, assignmentsRes] = await Promise.all([
          fetch(`${this._hwUrl}/api/courses/${courseId}`, { headers: authHeader }),
          fetch(`${this._hwUrl}/api/courses/${courseId}/assignments`, { headers: authHeader }),
        ]);
        if (!courseRes.ok) throw new Error('Failed to fetch course');
        if (!assignmentsRes.ok) throw new Error('Failed to fetch assignments');
        ({ course } = await courseRes.json());
        ({ assignments } = await assignmentsRes.json());
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }

      const assignment = assignments.find(a => String(a.id) === assignmentId);
      if (!assignment) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Assignment not found' }));
        return;
      }

      const { github_org } = course;
      const { repo_prefix } = assignment;

      if (!github_org || !repo_prefix) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Assignment has no repo_prefix or course has no github_org' }));
        return;
      }

      let matching;
      try {
        const allRepos = await this._listOrgRepos(github_org);
        matching = allRepos.filter(r => r.name.startsWith(repo_prefix));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }

      // Stream NDJSON from here on: start, then progress/result per repo, then done.
      const stream = startNdjson(res);
      try {
        const destBase = join(this._reposDir, courseId, assignmentId);
        mkdirSync(destBase, { recursive: true });

        stream.send({ type: 'start', total: matching.length });
        const results = [];
        for (const [index, repo] of matching.entries()) {
          stream.send({ type: 'progress', index, repo: repo.name });
          const result = await this._cloneInto(github_org, repo.name, join(destBase, repo.name), force);
          if (result.status === 'cloned') this._store.recordCloned(courseId, assignmentId, [repo.name]);
          const record = this._store.listCloned(courseId, assignmentId).find(r => r.repo === repo.name);
          const last_commit_at = result.status === 'error' ? null : await this._lastCommitAt(join(destBase, repo.name));
          const withTs = { ...result, cloned_at: record?.cloned_at ?? null, last_commit_at };
          results.push(withTs);
          stream.send({ type: 'result', result: withTs });
        }

        stream.end({ type: 'done', results, reposDir: destBase });
      } catch (err) {
        stream.end({ type: 'error', error: err.message });
      }
    };
  }

  count() {
    return async (req, res) => {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const [, courseId, assignmentId] = pathname.match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/clone$/);
      const destBase = join(this._reposDir, courseId, assignmentId);
      try {
        const dirs = readdirSync(destBase, { withFileTypes: true }).filter(e => e.isDirectory());
        const repoNames = new Set(dirs.map(e => e.name));
        const stored = this._store.listCloned(courseId, assignmentId);
        const repos = stored
          .filter(r => repoNames.has(r.repo))
          .map(r => ({ repo: r.repo, cloned_at: r.cloned_at }));
        const onDiskOnly = [...repoNames].filter(n => !stored.some(r => r.repo === n));
        for (const repo of onDiskOnly) repos.push({ repo, cloned_at: null });
        repos.sort((a, b) => a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : 0);
        await Promise.all(repos.map(async r => { r.last_commit_at = await this._lastCommitAt(join(destBase, r.repo)); }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ count: repos.length, repos }));
      } catch (err) {
        if (err.code === 'ENOENT') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ count: 0 }));
          return;
        }
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    };
  }

  async _cloneInto(org, repo, dest, force) {
    if (existsSync(dest)) {
      if (!force) return { repo, status: 'skipped' };
      rmSync(dest, { recursive: true, force: true });
    }
    try {
      const cloneUrl = `https://x-access-token:${this._githubToken}@github.com/${org}/${repo}`;
      await execFileAsync('git', ['clone', '--quiet', cloneUrl, dest]);
      return { repo, status: 'cloned' };
    } catch (err) {
      return { repo, status: 'error', message: err.message.replaceAll(this._githubToken, '***') };
    }
  }

  // ISO timestamp (UTC) of the newest commit in a cloned repo, or null if unavailable.
  async _lastCommitAt(dir) {
    try {
      const { stdout } = await execFileAsync('git', ['-C', dir, 'log', '-1', '--format=%ct']);
      const secs = Number(stdout.trim());
      return secs ? new Date(secs * 1000).toISOString() : null;
    } catch {
      return null;
    }
  }

  async _listOrgRepos(org) {
    const repos = [];
    let page = 1;
    while (true) {
      const res = await fetch(
        `https://api.github.com/orgs/${org}/repos?per_page=100&page=${page}&type=all&sort=full_name`,
        { headers: { Authorization: `Bearer ${this._githubToken}`, 'User-Agent': 'grade-app', Accept: 'application/vnd.github+json' } }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(`GitHub API ${res.status}: ${body.message ?? res.statusText}`);
      }
      const batch = await res.json();
      if (batch.length === 0) break;
      repos.push(...batch);
      if (batch.length < 100) break;
      page++;
    }
    return repos;
  }

  _extractToken(req) {
    return (req.headers.authorization ?? '').match(/^Bearer\s+(.+)$/i)?.[1]
      ?? (req.headers.cookie ?? '').match(this._cookiePat)?.[1]
      ?? null;
  }

  tree() {
    return (req, res) => {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const m = pathname.match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/tree$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repo] = m;
      if (!/^[\w.-]+$/.test(repo)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid repo name' }));
        return;
      }
      const repoDir = resolve(join(this._reposDir, courseId, assignmentId, repo));
      if (!existsSync(repoDir)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'repo not cloned' }));
        return;
      }
      try {
        const tree = this._buildTree(repoDir);
        const record = this._store.listCloned(courseId, assignmentId).find(r => r.repo === repo);
        const cloned_at = record?.cloned_at ?? null;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ tree, cloned_at }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    };
  }

  file() {
    return (req, res) => {
      const url = new URL(req.url, 'http://localhost');
      const m = url.pathname.match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/file$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repo] = m;
      const filePath = url.searchParams.get('path') ?? '';
      if (!/^[\w.-]+$/.test(repo) || !filePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid request' }));
        return;
      }
      const repoDir = resolve(join(this._reposDir, courseId, assignmentId, repo));
      const absFile = resolve(repoDir, filePath);
      if (!absFile.startsWith(repoDir + '/')) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forbidden' }));
        return;
      }
      try {
        const { size } = statSync(absFile);
        if (size > 1024 * 1024) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ tooBig: true }));
          return;
        }
        const buf = readFileSync(absFile);
        for (let i = 0; i < Math.min(buf.length, 8000); i++) {
          if (buf[i] === 0) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ binary: true }));
            return;
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ content: buf.toString('utf8') }));
      } catch (err) {
        if (err.code === 'ENOENT') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'not found' }));
        } else {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err.message }));
        }
      }
    };
  }

  cloneOne() {
    return async (req, res) => {
      if (!this._githubToken) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'GITHUB_TOKEN not configured' }));
        return;
      }
      const url = new URL(req.url, 'http://localhost');
      const m = url.pathname.match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/clone$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repo] = m;
      if (!/^[\w.-]+$/.test(repo)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid repo name' }));
        return;
      }
      const token = this._extractToken(req);
      const authHeader = token ? { Authorization: `Bearer ${token}` } : {};
      let course, assignment;
      try {
        const [courseRes, assignmentsRes] = await Promise.all([
          fetch(`${this._hwUrl}/api/courses/${courseId}`, { headers: authHeader }),
          fetch(`${this._hwUrl}/api/courses/${courseId}/assignments`, { headers: authHeader }),
        ]);
        if (!courseRes.ok) throw new Error('Failed to fetch course');
        if (!assignmentsRes.ok) throw new Error('Failed to fetch assignments');
        ({ course } = await courseRes.json());
        const { assignments } = await assignmentsRes.json();
        assignment = assignments.find(a => String(a.id) === assignmentId);
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
      if (!assignment) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Assignment not found' }));
        return;
      }
      const { github_org } = course;
      const { repo_prefix } = assignment;
      if (!repo.startsWith(repo_prefix)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'repo does not match assignment prefix' }));
        return;
      }
      const force = url.searchParams.get('force') === 'true';
      const destBase = join(this._reposDir, courseId, assignmentId);
      mkdirSync(destBase, { recursive: true });
      const dest = join(destBase, repo);
      if (existsSync(dest)) {
        if (!force) {
          const record = this._store.listCloned(courseId, assignmentId).find(r => r.repo === repo);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'skipped', cloned_at: record?.cloned_at ?? null }));
          return;
        }
        this._store.deleteCloned(courseId, assignmentId, repo);
        rmSync(dest, { recursive: true, force: true });
      }
      try {
        const cloneUrl = `https://x-access-token:${this._githubToken}@github.com/${github_org}/${repo}`;
        await execFileAsync('git', ['clone', '--quiet', cloneUrl, dest]);
        this._store.recordCloned(courseId, assignmentId, [repo]);
        const record = this._store.listCloned(courseId, assignmentId).find(r => r.repo === repo);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'cloned', cloned_at: record?.cloned_at ?? null }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message.replaceAll(this._githubToken, '***') }));
      }
    };
  }

  _buildTree(repoDir) {
    const walk = (dir) => {
      return readdirSync(dir, { withFileTypes: true })
        .filter(e => e.name !== '.git' && (e.isDirectory() || e.isFile()))
        .sort((a, b) => {
          if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
          return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
        })
        .map(e => {
          const full = join(dir, e.name);
          const path = full.slice(repoDir.length + 1);
          if (e.isDirectory()) return { name: e.name, path, type: 'dir', children: walk(full) };
          return { name: e.name, path, type: 'file' };
        });
    };
    return walk(repoDir);
  }
}
