import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { homedir } from 'os';

const RUNS_KEPT = 20;

function expandHome(p) {
  return p.startsWith('~/') ? resolve(homedir(), p.slice(2)) : resolve(p);
}

// Student workspaces (server-side clones edited from the hw workspace page)
// and their test-run history. Shares the courses database file.
export function makeWorkspaceStore(dbPath) {
  const resolvedPath = expandHome(dbPath);
  mkdirSync(dirname(resolvedPath), { recursive: true });

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL'); // Litestream replicates the WAL to R2
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      assignment_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      cloned_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_commit_sha TEXT,
      last_commit_at TEXT,
      PRIMARY KEY (assignment_id, github_user)
    );
    CREATE TABLE IF NOT EXISTS workspace_test_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      ran_at TEXT NOT NULL DEFAULT (datetime('now')),
      head_sha TEXT,
      dirty INTEGER NOT NULL DEFAULT 0,
      passed INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0,
      results_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_test_runs_ws
      ON workspace_test_runs (assignment_id, github_user, id);
  `);

  const stmtGetWorkspace = db.prepare(
    'SELECT * FROM workspaces WHERE assignment_id = ? AND github_user = ?'
  );
  const stmtRecordClone = db.prepare(`
    INSERT INTO workspaces (assignment_id, github_user) VALUES (?, ?)
    ON CONFLICT (assignment_id, github_user) DO UPDATE SET cloned_at = datetime('now')
  `);
  const stmtRecordCommit = db.prepare(`
    UPDATE workspaces SET last_commit_sha = ?, last_commit_at = datetime('now')
    WHERE assignment_id = ? AND github_user = ?
  `);
  const stmtAddRun = db.prepare(`
    INSERT INTO workspace_test_runs (assignment_id, github_user, head_sha, dirty, passed, total, results_json)
    VALUES (@assignment_id, @github_user, @head_sha, @dirty, @passed, @total, @results_json)
  `);
  const stmtPruneRuns = db.prepare(`
    DELETE FROM workspace_test_runs
    WHERE assignment_id = ? AND github_user = ? AND id NOT IN (
      SELECT id FROM workspace_test_runs WHERE assignment_id = ? AND github_user = ?
      ORDER BY id DESC LIMIT ${RUNS_KEPT}
    )
  `);
  const stmtLatestRun = db.prepare(`
    SELECT * FROM workspace_test_runs WHERE assignment_id = ? AND github_user = ?
    ORDER BY id DESC LIMIT 1
  `);
  const stmtListRuns = db.prepare(`
    SELECT id, ran_at, head_sha, dirty, passed, total FROM workspace_test_runs
    WHERE assignment_id = ? AND github_user = ? ORDER BY id DESC
  `);

  function getWorkspace({ assignment_id, github_user }) {
    return stmtGetWorkspace.get(assignment_id, github_user) ?? null;
  }

  function recordClone({ assignment_id, github_user }) {
    stmtRecordClone.run(assignment_id, github_user);
  }

  function recordCommit({ assignment_id, github_user, sha }) {
    stmtRecordCommit.run(sha, assignment_id, github_user);
  }

  function addTestRun({ assignment_id, github_user, head_sha, dirty, passed, total, results }) {
    stmtAddRun.run({
      assignment_id, github_user, head_sha, dirty: dirty ? 1 : 0, passed, total,
      results_json: JSON.stringify(results),
    });
    stmtPruneRuns.run(assignment_id, github_user, assignment_id, github_user);
  }

  function getLatestTestRun({ assignment_id, github_user }) {
    const row = stmtLatestRun.get(assignment_id, github_user);
    if (!row) return null;
    const { results_json, ...rest } = row;
    return { ...rest, dirty: rest.dirty === 1, results: JSON.parse(results_json) };
  }

  function listTestRuns({ assignment_id, github_user }) {
    return stmtListRuns.all(assignment_id, github_user).map(r => ({ ...r, dirty: r.dirty === 1 }));
  }

  return { getWorkspace, recordClone, recordCommit, addTestRun, getLatestTestRun, listTestRuns };
}
