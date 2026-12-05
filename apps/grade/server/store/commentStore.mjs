import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { homedir } from 'os';

function expandHome(p) {
  return p.startsWith('~/') ? resolve(homedir(), p.slice(2)) : resolve(p);
}

export function makeCommentStore(dbPath) {
  const resolvedPath = expandHome(dbPath);
  mkdirSync(dirname(resolvedPath), { recursive: true });

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL'); // Litestream replicates the WAL to R2
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS grading_comments (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id     TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      file_path     TEXT NOT NULL,
      body          TEXT NOT NULL,
      points        INTEGER,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (course_id, assignment_id, file_path, body)
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS student_comments (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      comment_id  INTEGER NOT NULL REFERENCES grading_comments(id) ON DELETE CASCADE,
      repo        TEXT NOT NULL,
      line_number INTEGER NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (comment_id, repo, line_number)
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS file_points (
      course_id     TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      file_path     TEXT NOT NULL,
      total_points  INTEGER NOT NULL,
      PRIMARY KEY (course_id, assignment_id, file_path)
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS feedback_pushes (
      course_id     TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      repo          TEXT NOT NULL,
      pushed_at     TEXT NOT NULL,
      review_url    TEXT,
      pr_number     INTEGER,
      PRIMARY KEY (course_id, assignment_id, repo)
    )
  `);
  const filePointsCols = new Set(db.prepare('PRAGMA table_info(file_points)').all().map(c => c.name));
  if (!filePointsCols.has('extra_credit')) {
    db.exec('ALTER TABLE file_points ADD COLUMN extra_credit INTEGER NOT NULL DEFAULT 0');
  }
  // Canvas grade-posting removed: drop the now-unused settings table.
  db.exec(`DROP TABLE IF EXISTS canvas_settings`);

  const stmtUpsertCanonical = db.prepare(`
    INSERT INTO grading_comments (course_id, assignment_id, file_path, body, points)
    VALUES (@course_id, @assignment_id, @file_path, @body, @points)
    ON CONFLICT (course_id, assignment_id, file_path, body) DO UPDATE SET
      points = excluded.points,
      updated_at = CASE
        WHEN excluded.points IS NOT grading_comments.points THEN datetime('now')
        ELSE grading_comments.updated_at
      END
    RETURNING id
  `);

  const stmtGetCanonicalId = db.prepare(`
    SELECT id FROM grading_comments
    WHERE course_id = ? AND assignment_id = ? AND file_path = ? AND body = ?
  `);

  const stmtInsertStudent = db.prepare(`
    INSERT INTO student_comments (comment_id, repo, line_number)
    VALUES (@comment_id, @repo, @line_number)
    ON CONFLICT (comment_id, repo, line_number) DO NOTHING
    RETURNING id
  `);

  const stmtList = db.prepare(`
    SELECT sc.id, sc.comment_id, sc.repo, sc.line_number, sc.created_at,
           gc.body, gc.points, gc.updated_at
    FROM student_comments sc
    JOIN grading_comments gc ON gc.id = sc.comment_id
    WHERE gc.course_id = ? AND gc.assignment_id = ? AND sc.repo = ? AND gc.file_path = ?
    ORDER BY sc.line_number, sc.id
  `);

  const stmtListForRepo = db.prepare(`
    SELECT sc.id, sc.comment_id, sc.repo, sc.line_number, sc.created_at,
           gc.body, gc.points, gc.updated_at, gc.file_path,
           CASE WHEN fp.pushed_at IS NOT NULL AND sc.created_at <= fp.pushed_at THEN 1 ELSE 0 END AS posted
    FROM student_comments sc
    JOIN grading_comments gc ON gc.id = sc.comment_id
    LEFT JOIN feedback_pushes fp
      ON fp.course_id = gc.course_id AND fp.assignment_id = gc.assignment_id AND fp.repo = sc.repo
    WHERE gc.course_id = ? AND gc.assignment_id = ? AND sc.repo = ?
    ORDER BY gc.file_path, sc.line_number, sc.id
  `);

  const stmtGetById = db.prepare(`
    SELECT sc.id, sc.comment_id, sc.repo, sc.line_number, sc.created_at,
           gc.body, gc.points, gc.updated_at, gc.file_path, gc.course_id, gc.assignment_id
    FROM student_comments sc
    JOIN grading_comments gc ON gc.id = sc.comment_id
    WHERE sc.id = ?
  `);

  const stmtUpdateCanonical = db.prepare(`
    UPDATE grading_comments SET body = @body, points = @points, updated_at = datetime('now')
    WHERE id = @id
  `);

  const stmtDeleteStudent = db.prepare(`
    DELETE FROM student_comments WHERE id = ?
  `);

  const stmtSuggestions = db.prepare(`
    SELECT gc.body, gc.points, COUNT(sc.id) as count
    FROM grading_comments gc
    LEFT JOIN student_comments sc ON sc.comment_id = gc.id
    WHERE gc.course_id = ? AND gc.assignment_id = ? AND gc.file_path = ?
    GROUP BY gc.id
    ORDER BY count DESC, gc.updated_at DESC
    LIMIT 20
  `);

  function listComments(courseId, assignmentId, repo, filePath) {
    return stmtList.all(courseId, assignmentId, repo, filePath);
  }

  function listCommentsForRepo(courseId, assignmentId, repo) {
    return stmtListForRepo.all(courseId, assignmentId, repo);
  }

  function addComment(courseId, assignmentId, repo, filePath, lineNumber, body, points) {
    stmtUpsertCanonical.get({ course_id: courseId, assignment_id: assignmentId, file_path: filePath, body, points: points ?? null });
    const canonical = stmtGetCanonicalId.get(courseId, assignmentId, filePath, body);
    const row = stmtInsertStudent.get({ comment_id: canonical.id, repo, line_number: lineNumber });
    const id = row?.id ?? db.prepare(`SELECT id FROM student_comments WHERE comment_id = ? AND repo = ? AND line_number = ?`).get(canonical.id, repo, lineNumber)?.id;
    return stmtGetById.get(id);
  }

  const stmtFindStudent = db.prepare(`
    SELECT id, created_at FROM student_comments WHERE comment_id = ? AND repo = ? AND line_number = ?
  `);
  const stmtListStudentsForCanonical = db.prepare(`
    SELECT id, repo, line_number, created_at FROM student_comments WHERE comment_id = ?
  `);
  const stmtMoveStudent = db.prepare(`
    UPDATE student_comments SET comment_id = ? WHERE id = ?
  `);
  const stmtKeepEarliestCreatedAt = db.prepare(`
    UPDATE student_comments SET created_at = MIN(created_at, ?) WHERE id = ?
  `);
  const stmtDeleteCanonical = db.prepare(`
    DELETE FROM grading_comments WHERE id = ?
  `);

  // Edits apply to the canonical comment, so every repo sharing it sees the change.
  // If the new body matches another canonical comment in the same file, the two are
  // merged into that one (rewriting the body would violate the UNIQUE constraint).
  const updateComment = db.transaction((studentCommentId, body, points) => {
    const existing = stmtGetById.get(studentCommentId);
    if (!existing) return null;
    const target = stmtGetCanonicalId.get(existing.course_id, existing.assignment_id, existing.file_path, body);
    if (!target || target.id === existing.comment_id) {
      stmtUpdateCanonical.run({ id: existing.comment_id, body, points: points ?? null });
      return stmtGetById.get(studentCommentId);
    }

    let resultId = studentCommentId;
    for (const sc of stmtListStudentsForCanonical.all(existing.comment_id)) {
      const dup = stmtFindStudent.get(target.id, sc.repo, sc.line_number);
      if (dup) {
        // Same line already carries the target comment: keep that row, preserving the
        // earlier created_at so an already-posted comment still counts as posted.
        stmtKeepEarliestCreatedAt.run(sc.created_at, dup.id);
        stmtDeleteStudent.run(sc.id);
        if (sc.id === studentCommentId) resultId = dup.id;
      } else {
        stmtMoveStudent.run(target.id, sc.id);
      }
    }
    stmtDeleteCanonical.run(existing.comment_id);
    stmtUpdateCanonical.run({ id: target.id, body, points: points ?? null });
    return stmtGetById.get(resultId);
  });

  function deleteComment(studentCommentId) {
    stmtDeleteStudent.run(studentCommentId);
  }

  function listSuggestions(courseId, assignmentId, filePath) {
    return stmtSuggestions.all(courseId, assignmentId, filePath);
  }

  const stmtGetFilePoints = db.prepare(`
    SELECT file_path, total_points, extra_credit FROM file_points
    WHERE course_id = ? AND assignment_id = ?
    ORDER BY file_path
  `);
  // A null @extra_credit leaves an existing flag as it is (new rows default to regular).
  const stmtSetFilePoints = db.prepare(`
    INSERT INTO file_points (course_id, assignment_id, file_path, total_points, extra_credit)
    VALUES (@course_id, @assignment_id, @file_path, @total_points, COALESCE(@extra_credit, 0))
    ON CONFLICT (course_id, assignment_id, file_path) DO UPDATE SET
      total_points = excluded.total_points,
      extra_credit = COALESCE(@extra_credit, file_points.extra_credit)
  `);
  const stmtDeleteFilePoints = db.prepare(`
    DELETE FROM file_points WHERE course_id = ? AND assignment_id = ? AND file_path = ?
  `);
  const stmtDeleteFilePointsByAssignment = db.prepare(`
    DELETE FROM file_points WHERE course_id = ? AND assignment_id = ?
  `);
  const stmtDeleteCommentsByAssignment = db.prepare(`
    DELETE FROM grading_comments WHERE course_id = ? AND assignment_id = ?
  `);

  function getFilePoints(courseId, assignmentId) {
    return stmtGetFilePoints.all(courseId, assignmentId)
      .map(row => ({ ...row, extra_credit: row.extra_credit === 1 }));
  }

  // extraCredit: true/false sets the flag; undefined keeps the current one.
  function setFilePoints(courseId, assignmentId, filePath, totalPoints, extraCredit) {
    stmtSetFilePoints.run({
      course_id: courseId,
      assignment_id: assignmentId,
      file_path: filePath,
      total_points: totalPoints,
      extra_credit: extraCredit == null ? null : (extraCredit ? 1 : 0),
    });
  }

  function deleteFilePoints(courseId, assignmentId, filePath) {
    stmtDeleteFilePoints.run(courseId, assignmentId, filePath);
  }

  const stmtGetScores = db.prepare(`
    SELECT sc.repo, gc.file_path, SUM(gc.points) as delta
    FROM student_comments sc
    JOIN grading_comments gc ON gc.id = sc.comment_id
    WHERE gc.course_id = ? AND gc.assignment_id = ?
      AND gc.points IS NOT NULL
      AND gc.file_path IN (SELECT file_path FROM file_points WHERE course_id = ? AND assignment_id = ?)
    GROUP BY sc.repo, gc.file_path
  `);

  const stmtCommentFileCounts = db.prepare(`
    SELECT sc.repo, gc.file_path, COUNT(*) as count
    FROM student_comments sc
    JOIN grading_comments gc ON gc.id = sc.comment_id
    WHERE gc.course_id = ? AND gc.assignment_id = ?
      AND gc.file_path IN (SELECT file_path FROM file_points WHERE course_id = ? AND assignment_id = ?)
    GROUP BY sc.repo, gc.file_path
  `);

  const stmtReusedComments = db.prepare(`
    SELECT gc.body, gc.points, gc.file_path,
           COUNT(DISTINCT sc.repo) as count,
           COUNT(DISTINCT CASE WHEN fp.pushed_at IS NOT NULL AND sc.created_at <= fp.pushed_at THEN sc.repo END) as posted_count
    FROM student_comments sc
    JOIN grading_comments gc ON gc.id = sc.comment_id
    LEFT JOIN feedback_pushes fp
      ON fp.course_id = gc.course_id AND fp.assignment_id = gc.assignment_id AND fp.repo = sc.repo
    WHERE gc.course_id = ? AND gc.assignment_id = ?
    GROUP BY gc.id
    HAVING count > 0
    ORDER BY count DESC, gc.file_path ASC
  `);

  const stmtReusedCommentsWithRepos = db.prepare(`
    SELECT gc.id, gc.body, gc.points, gc.file_path,
           COUNT(DISTINCT sc.repo) as count,
           GROUP_CONCAT(DISTINCT sc.repo) as repos_csv
    FROM student_comments sc
    JOIN grading_comments gc ON gc.id = sc.comment_id
    WHERE gc.course_id = ? AND gc.assignment_id = ?
    GROUP BY gc.id
    HAVING count > 0
    ORDER BY count DESC, gc.file_path ASC
  `);

  function getScores(courseId, assignmentId) {
    return stmtGetScores.all(courseId, assignmentId, courseId, assignmentId);
  }

  function getCommentFileCounts(courseId, assignmentId) {
    return stmtCommentFileCounts.all(courseId, assignmentId, courseId, assignmentId);
  }

  function getReusedComments(courseId, assignmentId) {
    return stmtReusedComments.all(courseId, assignmentId);
  }

  function getReusedCommentsWithRepos(courseId, assignmentId) {
    return stmtReusedCommentsWithRepos.all(courseId, assignmentId).map(row => ({
      id: row.id,
      body: row.body,
      points: row.points,
      file_path: row.file_path,
      count: row.count,
      repos: row.repos_csv ? row.repos_csv.split(',') : [],
    }));
  }

  function deleteByAssignment(courseId, assignmentId) {
    stmtDeleteCommentsByAssignment.run(courseId, assignmentId);
    stmtDeleteFilePointsByAssignment.run(courseId, assignmentId);
  }

  const stmtGetAllComments = db.prepare(`
    SELECT sc.repo, gc.file_path, gc.body, gc.points, sc.line_number,
           sc.created_at AS sc_created_at, gc.updated_at AS gc_updated_at
    FROM student_comments sc
    JOIN grading_comments gc ON gc.id = sc.comment_id
    WHERE gc.course_id = ? AND gc.assignment_id = ?
    ORDER BY gc.file_path, sc.line_number
  `);

  const stmtGetFeedbackPushes = db.prepare(`
    SELECT repo, pushed_at, pr_number FROM feedback_pushes
    WHERE course_id = ? AND assignment_id = ?
  `);

  const stmtGetFeedbackPush = db.prepare(`
    SELECT pushed_at, review_url, pr_number FROM feedback_pushes
    WHERE course_id = ? AND assignment_id = ? AND repo = ?
  `);

  const stmtRecordFeedbackPush = db.prepare(`
    INSERT INTO feedback_pushes (course_id, assignment_id, repo, pushed_at, review_url, pr_number)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (course_id, assignment_id, repo)
    DO UPDATE SET pushed_at = excluded.pushed_at, review_url = excluded.review_url, pr_number = excluded.pr_number
  `);

  function getAllCommentsByRepo(courseId, assignmentId) {
    return stmtGetAllComments.all(courseId, assignmentId);
  }

  function getFeedbackPushes(courseId, assignmentId) {
    return stmtGetFeedbackPushes.all(courseId, assignmentId);
  }

  function getFeedbackPush(courseId, assignmentId, repo) {
    return stmtGetFeedbackPush.get(courseId, assignmentId, repo) ?? null;
  }

  function recordFeedbackPush(courseId, assignmentId, repo, pushedAt, reviewUrl, prNumber) {
    stmtRecordFeedbackPush.run(courseId, assignmentId, repo, pushedAt, reviewUrl ?? null, prNumber ?? null);
  }

  function getComment(studentCommentId) {
    return stmtGetById.get(studentCommentId) ?? null;
  }

  return { listComments, listCommentsForRepo, addComment, updateComment, deleteComment, getComment, listSuggestions, getFilePoints, setFilePoints, deleteFilePoints, getScores, getCommentFileCounts, getReusedComments, getReusedCommentsWithRepos, deleteByAssignment, getAllCommentsByRepo, getFeedbackPushes, getFeedbackPush, recordFeedbackPush };
}
