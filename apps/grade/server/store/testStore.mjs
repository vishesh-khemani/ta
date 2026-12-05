import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { homedir } from 'os';

function expandHome(p) {
  return p.startsWith('~/') ? resolve(homedir(), p.slice(2)) : resolve(p);
}

export function makeTestStore(dbPath) {
  const resolvedPath = expandHome(dbPath);
  mkdirSync(dirname(resolvedPath), { recursive: true });

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL'); // Litestream replicates the WAL to R2
  db.pragma('foreign_keys = ON');
  db.exec(`DROP TABLE IF EXISTS test_results`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS test_runs (
      course_id     TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      repo          TEXT NOT NULL,
      ran_at        TEXT NOT NULL,
      run_error     TEXT,
      results       TEXT NOT NULL DEFAULT '{"packages":[]}',
      PRIMARY KEY (course_id, assignment_id, repo),
      FOREIGN KEY (course_id, assignment_id, repo)
        REFERENCES cloned_repos(course_id, assignment_id, repo) ON DELETE CASCADE
    )
  `);

  const stmtDelete = db.prepare(`
    DELETE FROM test_runs WHERE course_id = ? AND assignment_id = ? AND repo = ?
  `);

  const stmtInsert = db.prepare(`
    INSERT INTO test_runs (course_id, assignment_id, repo, ran_at, run_error, results)
    VALUES (@course_id, @assignment_id, @repo, datetime('now'), @run_error, @results)
  `);

  const stmtGet = db.prepare(`
    SELECT repo, ran_at, run_error, results
    FROM test_runs
    WHERE course_id = ? AND assignment_id = ? AND repo = ?
  `);

  const stmtList = db.prepare(`
    SELECT repo, ran_at, run_error, results
    FROM test_runs
    WHERE course_id = ? AND assignment_id = ?
    ORDER BY repo
  `);

  function recordResult(course_id, assignment_id, repo, { run_error, packages }) {
    stmtDelete.run(course_id, assignment_id, repo);
    stmtInsert.run({
      course_id,
      assignment_id,
      repo,
      run_error: run_error ?? null,
      results: JSON.stringify({ packages: packages ?? [] }),
    });
  }

  function getResult(course_id, assignment_id, repo) {
    const r = stmtGet.get(course_id, assignment_id, repo);
    if (!r) return null;
    return { repo: r.repo, ran_at: r.ran_at, run_error: r.run_error, ...JSON.parse(r.results) };
  }

  function listResults(course_id, assignment_id) {
    return stmtList.all(course_id, assignment_id).map(r => ({
      repo: r.repo,
      ran_at: r.ran_at,
      run_error: r.run_error,
      ...JSON.parse(r.results),
    }));
  }

  return { recordResult, getResult, listResults };
}
