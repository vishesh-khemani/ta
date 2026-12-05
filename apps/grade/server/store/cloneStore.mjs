import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { homedir } from 'os';

function expandHome(p) {
  return p.startsWith('~/') ? resolve(homedir(), p.slice(2)) : resolve(p);
}

export function makeCloneStore(dbPath) {
  const resolvedPath = expandHome(dbPath);
  mkdirSync(dirname(resolvedPath), { recursive: true });

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL'); // Litestream replicates the WAL to R2
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloned_repos (
      course_id TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      repo TEXT NOT NULL,
      cloned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (course_id, assignment_id, repo)
    )
  `);

  const stmtUpsert = db.prepare(`
    INSERT INTO cloned_repos (course_id, assignment_id, repo, cloned_at)
    VALUES (@course_id, @assignment_id, @repo, datetime('now'))
    ON CONFLICT(course_id, assignment_id, repo)
    DO UPDATE SET cloned_at = excluded.cloned_at
  `);

  const stmtList = db.prepare(`
    SELECT repo, cloned_at FROM cloned_repos
    WHERE course_id = ? AND assignment_id = ?
    ORDER BY repo
  `);

  const upsertMany = db.transaction((course_id, assignment_id, repos) => {
    for (const repo of repos) {
      stmtUpsert.run({ course_id, assignment_id, repo });
    }
  });

  const stmtDelete = db.prepare(`
    DELETE FROM cloned_repos
    WHERE course_id = ? AND assignment_id = ? AND repo = ?
  `);

  function recordCloned(course_id, assignment_id, repos) {
    upsertMany(course_id, assignment_id, repos);
  }

  function deleteCloned(course_id, assignment_id, repo) {
    stmtDelete.run(course_id, assignment_id, repo);
  }

  function listCloned(course_id, assignment_id) {
    return stmtList.all(course_id, assignment_id);
  }

  const stmtDeleteByAssignment = db.prepare(`
    DELETE FROM cloned_repos WHERE course_id = ? AND assignment_id = ?
  `);

  function deleteByAssignment(courseId, assignmentId) {
    stmtDeleteByAssignment.run(courseId, assignmentId);
  }

  return { recordCloned, deleteCloned, listCloned, deleteByAssignment };
}
