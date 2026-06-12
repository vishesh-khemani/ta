import { join } from 'path';
import { runMavenTests } from '../testRunner.mjs';

export class TestHandler {
  constructor({ reposDir, cookiePat, adminUsernames, testStore, cloneStore }) {
    this._reposDir = reposDir;
    this._cookiePat = cookiePat;
    this._adminUsernames = adminUsernames;
    this._testStore = testStore;
    this._cloneStore = cloneStore;
  }

  list() {
    return (req, res) => {
      if (!this._requireAdmin(req, res)) return;
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/tests$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      const results = this._testStore.listResults(courseId, assignmentId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ results }));
    };
  }

  getOne() {
    return (req, res) => {
      if (!this._requireAdmin(req, res)) return;
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/tests$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repo] = m;
      const result = this._testStore.getResult(courseId, assignmentId, repo);
      if (!result) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'no results' })); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    };
  }

  runOne() {
    return async (req, res) => {
      if (!this._requireAdmin(req, res)) return;
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/tests\/run$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repo] = m;
      if (!/^[\w.-]+$/.test(repo)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid repo name' }));
        return;
      }
      const repoDir = join(this._reposDir, courseId, assignmentId, repo);
      const result = await runMavenTests(repoDir);
      this._testStore.recordResult(courseId, assignmentId, repo, result);
      const stored = this._testStore.getResult(courseId, assignmentId, repo);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(stored));
    };
  }

  run() {
    return async (req, res) => {
      if (!this._requireAdmin(req, res)) return;
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/tests\/run$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;

      const cloned = this._cloneStore.listCloned(courseId, assignmentId);
      const results = [];

      for (const { repo } of cloned) {
        const repoDir = join(this._reposDir, courseId, assignmentId, repo);
        const result = await runMavenTests(repoDir);
        this._testStore.recordResult(courseId, assignmentId, repo, result);
        results.push(this._testStore.getResult(courseId, assignmentId, repo));
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ results }));
    };
  }

  _requireAdmin(req, res) {
    if (!this._adminUsernames.has(req.user?.github_username)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'forbidden' }));
      return false;
    }
    return true;
  }
}
