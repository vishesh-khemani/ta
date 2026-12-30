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
    -- Edit activity the workspace reports, per file and minute (server time).
    CREATE TABLE IF NOT EXISTS workspace_activity (
      assignment_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      file_path TEXT NOT NULL,
      bucket_start TEXT NOT NULL,
      typed_chars INTEGER NOT NULL DEFAULT 0,
      paste_chars INTEGER NOT NULL DEFAULT 0,
      history_chars INTEGER NOT NULL DEFAULT 0,
      deleted_chars INTEGER NOT NULL DEFAULT 0,
      max_paste INTEGER NOT NULL DEFAULT 0,
      changes INTEGER NOT NULL DEFAULT 0,
      active_ms INTEGER NOT NULL DEFAULT 0,
      blocked_pastes INTEGER NOT NULL DEFAULT 0,
      blocked_chars INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (assignment_id, github_user, file_path, bucket_start)
    );
    -- Each save: what the server saw change, and how much of it the
    -- workspace reported typing or pasting from inside since the last save.
    CREATE TABLE IF NOT EXISTS workspace_saves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      file_path TEXT NOT NULL,
      saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      added_chars INTEGER NOT NULL,
      removed_chars INTEGER NOT NULL,
      explained_chars INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_saves_ws
      ON workspace_saves (assignment_id, github_user, id);
    -- Characters reported since each file's last save, used up by the next one.
    CREATE TABLE IF NOT EXISTS workspace_unsaved_edits (
      assignment_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      file_path TEXT NOT NULL,
      explained_chars INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (assignment_id, github_user, file_path)
    );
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

  const ACTIVITY_COUNTERS = ['typed_chars', 'paste_chars', 'history_chars', 'deleted_chars', 'changes', 'active_ms', 'blocked_pastes', 'blocked_chars'];
  const stmtAddActivity = db.prepare(`
    INSERT INTO workspace_activity (assignment_id, github_user, file_path, bucket_start, max_paste, ${ACTIVITY_COUNTERS.join(', ')})
    VALUES (@assignment_id, @github_user, @file_path, @bucket_start, @max_paste, ${ACTIVITY_COUNTERS.map(c => `@${c}`).join(', ')})
    ON CONFLICT (assignment_id, github_user, file_path, bucket_start) DO UPDATE SET
      max_paste = MAX(max_paste, excluded.max_paste),
      ${ACTIVITY_COUNTERS.map(c => `${c} = ${c} + excluded.${c}`).join(',\n      ')}
  `);
  const stmtAddUnsaved = db.prepare(`
    INSERT INTO workspace_unsaved_edits (assignment_id, github_user, file_path, explained_chars) VALUES (?, ?, ?, ?)
    ON CONFLICT (assignment_id, github_user, file_path) DO UPDATE SET explained_chars = explained_chars + excluded.explained_chars
  `);
  const stmtGetUnsaved = db.prepare('SELECT explained_chars FROM workspace_unsaved_edits WHERE assignment_id = ? AND github_user = ? AND file_path = ?');
  const stmtClearUnsaved = db.prepare('DELETE FROM workspace_unsaved_edits WHERE assignment_id = ? AND github_user = ? AND file_path = ?');
  const stmtAddSave = db.prepare(`
    INSERT INTO workspace_saves (assignment_id, github_user, file_path, added_chars, removed_chars, explained_chars)
    VALUES (@assignment_id, @github_user, @file_path, @added_chars, @removed_chars, @explained_chars)
  `);
  const stmtListActivity = db.prepare(`
    SELECT * FROM workspace_activity WHERE assignment_id = ? AND github_user = ? ORDER BY bucket_start, file_path
  `);
  const stmtListSaves = db.prepare(`
    SELECT * FROM workspace_saves WHERE assignment_id = ? AND github_user = ? ORDER BY id
  `);
  const stmtActivityTotals = db.prepare(`
    SELECT github_user, ${ACTIVITY_COUNTERS.map(c => `SUM(${c}) AS ${c}`).join(', ')}, MAX(paste_chars) AS max_paste_bucket,
      MAX(typed_chars) AS max_typed_bucket, MIN(bucket_start) AS first_at, MAX(bucket_start) AS last_at
    FROM workspace_activity WHERE assignment_id = ? GROUP BY github_user
  `);
  const stmtListAssignmentSaves = db.prepare(`
    SELECT * FROM workspace_saves WHERE assignment_id = ? ORDER BY id
  `);

  // rows: [{ file_path, bucket_start, typed_chars, ... }], already validated.
  // Each row's typed, pasted and undone characters also count toward
  // explaining that file's next save.
  const addActivityTx = db.transaction((assignment_id, github_user, rows) => {
    for (const row of rows) {
      stmtAddActivity.run({ assignment_id, github_user, ...row });
      const explained = row.typed_chars + row.paste_chars + row.history_chars;
      if (explained > 0) stmtAddUnsaved.run(assignment_id, github_user, row.file_path, explained);
    }
  });

  function addActivity({ assignment_id, github_user, rows }) {
    addActivityTx(assignment_id, github_user, rows);
  }

  // Records a save, using up the characters reported for the file since its
  // previous save.
  const recordSaveTx = db.transaction(({ assignment_id, github_user, file_path, added_chars, removed_chars }) => {
    const explained_chars = stmtGetUnsaved.get(assignment_id, github_user, file_path)?.explained_chars ?? 0;
    stmtClearUnsaved.run(assignment_id, github_user, file_path);
    stmtAddSave.run({ assignment_id, github_user, file_path, added_chars, removed_chars, explained_chars });
    return { explained_chars };
  });

  function recordSave(save) {
    return recordSaveTx(save);
  }

  function listActivity({ assignment_id, github_user }) {
    return stmtListActivity.all(assignment_id, github_user);
  }

  function listSaves({ assignment_id, github_user }) {
    return stmtListSaves.all(assignment_id, github_user);
  }

  // Per student: activity totals, and every save, for the assignment overview.
  function assignmentActivity(assignment_id) {
    return { totals: stmtActivityTotals.all(assignment_id), saves: stmtListAssignmentSaves.all(assignment_id) };
  }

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

  return { getWorkspace, recordClone, recordCommit, addTestRun, getLatestTestRun, listTestRuns, addActivity, recordSave, listActivity, listSaves, assignmentActivity };
}
