import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { makeCommentStore } from '../server/store/commentStore.mjs';

function tmpDb() {
  return path.join(os.tmpdir(), `comment-test-${Math.random().toString(36).slice(2)}.db`);
}

function cleanup(p) {
  try { fs.unlinkSync(p); } catch { /* ignore */ }
}

// ── addComment / listComments ──────────────────────────────────────────────────

test('commentStore: listComments returns [] when no comments', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    assert.deepEqual(store.listComments('1', '1', 'hw1-alice', 'Foo.java'), []);
  } finally { cleanup(p); }
});

test('commentStore: addComment returns comment with all fields', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const c = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Missing null check', -2);
    assert.ok(c.id);
    assert.equal(c.repo, 'hw1-alice');
    assert.equal(c.line_number, 10);
    assert.equal(c.body, 'Missing null check');
    assert.equal(c.points, -2);
    assert.ok(c.created_at);
  } finally { cleanup(p); }
});

test('commentStore: addComment with null points stores null', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const c = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 5, 'Good work', null);
    assert.equal(c.points, null);
  } finally { cleanup(p); }
});

test('commentStore: listComments returns comments sorted by line_number', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 20, 'Line 20', null);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 5, 'Line 5', null);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 12, 'Line 12', null);
    const lines = store.listComments('1', '1', 'hw1-alice', 'Foo.java').map(c => c.line_number);
    assert.deepEqual(lines, [5, 12, 20]);
  } finally { cleanup(p); }
});

test('commentStore: listComments is scoped to repo and filePath', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 1, 'Alice Foo comment', null);
    store.addComment('1', '1', 'hw1-bob',   'Foo.java', 1, 'Bob Foo comment', null);
    store.addComment('1', '1', 'hw1-alice', 'Bar.java', 1, 'Alice Bar comment', null);
    assert.equal(store.listComments('1', '1', 'hw1-alice', 'Foo.java').length, 1);
    assert.equal(store.listComments('1', '1', 'hw1-bob', 'Foo.java').length, 1);
    assert.equal(store.listComments('1', '1', 'hw1-alice', 'Bar.java').length, 1);
  } finally { cleanup(p); }
});

test('commentStore: same body comment on two repos shares one canonical', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const c1 = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Missing null check', -2);
    const c2 = store.addComment('1', '1', 'hw1-bob',   'Foo.java', 15, 'Missing null check', -2);
    assert.equal(c1.comment_id, c2.comment_id, 'should share canonical comment_id');
    assert.notEqual(c1.id, c2.id, 'but have distinct student_comment ids');
  } finally { cleanup(p); }
});

test('commentStore: addComment is idempotent for same repo/line/body', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Note', null);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Note', null);
    assert.equal(store.listComments('1', '1', 'hw1-alice', 'Foo.java').length, 1);
  } finally { cleanup(p); }
});

// ── getComment ─────────────────────────────────────────────────────────────────

test('commentStore: getComment returns comment by id', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const added = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 7, 'Good', null);
    const found = store.getComment(added.id);
    assert.ok(found);
    assert.equal(found.id, added.id);
    assert.equal(found.body, 'Good');
  } finally { cleanup(p); }
});

test('commentStore: getComment returns null for non-existent id', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    assert.equal(store.getComment(9999), null);
  } finally { cleanup(p); }
});

// ── updateComment ──────────────────────────────────────────────────────────────

test('commentStore: updateComment changes body and points', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const c = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Old body', -1);
    const updated = store.updateComment(c.id, 'New body', -3);
    assert.equal(updated.body, 'New body');
    assert.equal(updated.points, -3);
  } finally { cleanup(p); }
});

test('commentStore: updateComment propagates to all repos sharing the same canonical', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const c1 = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Shared body', -2);
    const c2 = store.addComment('1', '1', 'hw1-bob',   'Foo.java', 20, 'Shared body', -2);
    store.updateComment(c1.id, 'Fixed body', -1);
    const aliceRefreshed = store.getComment(c1.id);
    const bobRefreshed   = store.getComment(c2.id);
    assert.equal(aliceRefreshed.body, 'Fixed body');
    assert.equal(bobRefreshed.body, 'Fixed body');
    assert.equal(aliceRefreshed.points, -1);
    assert.equal(bobRefreshed.points, -1);
  } finally { cleanup(p); }
});

test('commentStore: updateComment returns null for non-existent id', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    assert.equal(store.updateComment(9999, 'Body', null), null);
  } finally { cleanup(p); }
});

test('commentStore: updateComment to a body already used in the file merges instead of throwing', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const a = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Typo body', -1);
    const b = store.addComment('1', '1', 'hw1-bob',   'Foo.java', 20, 'Real body', -2);
    const updated = store.updateComment(a.id, 'Real body', -3);
    assert.equal(updated.id, a.id);
    assert.equal(updated.body, 'Real body');
    assert.equal(updated.points, -3);
    assert.equal(updated.comment_id, b.comment_id);
    assert.equal(store.getComment(b.id).points, -3);
    const bodies = store.listSuggestions('1', '1', 'Foo.java').map(s => s.body);
    assert.deepEqual(bodies, ['Real body']);
  } finally { cleanup(p); }
});

test('commentStore: merging onto a line that already has the target comment keeps one row', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const a = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Typo body', -1);
    const b = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Real body', -2);
    const updated = store.updateComment(a.id, 'Real body', -2);
    assert.equal(updated.id, b.id);
    assert.equal(store.getComment(a.id), null);
    assert.equal(store.listComments('1', '1', 'hw1-alice', 'Foo.java').length, 1);
  } finally { cleanup(p); }
});

test('commentStore: updateComment with the same body in another file does not merge', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const a = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Old', -1);
    const b = store.addComment('1', '1', 'hw1-alice', 'Bar.java', 10, 'New', -2);
    const updated = store.updateComment(a.id, 'New', -1);
    assert.notEqual(updated.comment_id, b.comment_id);
    assert.equal(store.getComment(b.id).points, -2);
  } finally { cleanup(p); }
});

// ── deleteComment ──────────────────────────────────────────────────────────────

test('commentStore: deleteComment removes the comment', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const c = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Delete me', null);
    store.deleteComment(c.id);
    assert.equal(store.getComment(c.id), null);
    assert.deepEqual(store.listComments('1', '1', 'hw1-alice', 'Foo.java'), []);
  } finally { cleanup(p); }
});

test('commentStore: deleteComment only removes the targeted student comment', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    const c1 = store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Shared', -1);
    const c2 = store.addComment('1', '1', 'hw1-bob',   'Foo.java', 20, 'Shared', -1);
    store.deleteComment(c1.id);
    assert.equal(store.getComment(c1.id), null);
    assert.ok(store.getComment(c2.id), 'bob comment should still exist');
  } finally { cleanup(p); }
});

// ── listSuggestions ────────────────────────────────────────────────────────────

test('commentStore: listSuggestions returns [] when no comments', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    assert.deepEqual(store.listSuggestions('1', '1', 'Foo.java'), []);
  } finally { cleanup(p); }
});

test('commentStore: listSuggestions returns unique bodies with their points', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Missing null check', -2);
    store.addComment('1', '1', 'hw1-bob',   'Foo.java', 15, 'Missing null check', -2);
    store.addComment('1', '1', 'hw1-carol', 'Foo.java', 20, 'Add Javadoc', -1);
    const suggestions = store.listSuggestions('1', '1', 'Foo.java');
    assert.equal(suggestions.length, 2);
    const bodies = suggestions.map(s => s.body);
    assert.ok(bodies.includes('Missing null check'));
    assert.ok(bodies.includes('Add Javadoc'));
  } finally { cleanup(p); }
});

test('commentStore: listSuggestions is scoped to course/assignment/file', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 1, 'In Foo', null);
    store.addComment('1', '1', 'hw1-alice', 'Bar.java', 1, 'In Bar', null);
    const fooSuggestions = store.listSuggestions('1', '1', 'Foo.java');
    assert.equal(fooSuggestions.length, 1);
    assert.equal(fooSuggestions[0].body, 'In Foo');
  } finally { cleanup(p); }
});

// ── file points ────────────────────────────────────────────────────────────────

test('commentStore: getFilePoints returns [] when none set', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    assert.deepEqual(store.getFilePoints('1', '1'), []);
  } finally { cleanup(p); }
});

test('commentStore: setFilePoints and getFilePoints round-trips', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.setFilePoints('1', '1', 'Bar.java', 10);
    const fp = store.getFilePoints('1', '1');
    assert.equal(fp.length, 2);
    assert.equal(fp[0].file_path, 'Bar.java');
    assert.equal(fp[0].total_points, 10);
    assert.equal(fp[1].file_path, 'Foo.java');
    assert.equal(fp[1].total_points, 20);
  } finally { cleanup(p); }
});

test('commentStore: setFilePoints updates existing entry', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.setFilePoints('1', '1', 'Foo.java', 15);
    const fp = store.getFilePoints('1', '1');
    assert.equal(fp.length, 1);
    assert.equal(fp[0].total_points, 15);
  } finally { cleanup(p); }
});

test('commentStore: file points default to regular and can be flagged extra credit', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'q1.md', 10);
    store.setFilePoints('1', '1', 'q2_extra.md', 5, true);
    const [q1, q2] = store.getFilePoints('1', '1');
    assert.equal(q1.extra_credit, false);
    assert.equal(q2.extra_credit, true);
  } finally { cleanup(p); }
});

test('commentStore: changing points without a flag keeps extra credit; an explicit false clears it', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'q2_extra.md', 5, true);
    store.setFilePoints('1', '1', 'q2_extra.md', 8);
    assert.deepEqual(store.getFilePoints('1', '1')[0], { file_path: 'q2_extra.md', total_points: 8, extra_credit: true });
    store.setFilePoints('1', '1', 'q2_extra.md', 8, false);
    assert.equal(store.getFilePoints('1', '1')[0].extra_credit, false);
  } finally { cleanup(p); }
});

test('commentStore: adds the extra_credit column to an existing file_points table', () => {
  const p = tmpDb();
  try {
    const db = new Database(p);
    db.exec(`CREATE TABLE file_points (course_id TEXT NOT NULL, assignment_id TEXT NOT NULL, file_path TEXT NOT NULL,
      total_points INTEGER NOT NULL, PRIMARY KEY (course_id, assignment_id, file_path))`);
    db.prepare(`INSERT INTO file_points VALUES ('1', '1', 'Foo.java', 20)`).run();
    db.close();
    const store = makeCommentStore(p);
    assert.deepEqual(store.getFilePoints('1', '1'), [{ file_path: 'Foo.java', total_points: 20, extra_credit: false }]);
  } finally { cleanup(p); }
});

test('commentStore: deleteFilePoints removes a specific file', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.setFilePoints('1', '1', 'Bar.java', 10);
    store.deleteFilePoints('1', '1', 'Foo.java');
    const fp = store.getFilePoints('1', '1');
    assert.equal(fp.length, 1);
    assert.equal(fp[0].file_path, 'Bar.java');
  } finally { cleanup(p); }
});

test('commentStore: getFilePoints is scoped to course and assignment', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.setFilePoints('1', '2', 'Foo.java', 30);
    assert.equal(store.getFilePoints('1', '1')[0].total_points, 20);
    assert.equal(store.getFilePoints('1', '2')[0].total_points, 30);
  } finally { cleanup(p); }
});

// ── getScores ──────────────────────────────────────────────────────────────────

test('commentStore: getScores returns [] when no comments', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    assert.deepEqual(store.getScores('1', '1'), []);
  } finally { cleanup(p); }
});

test('commentStore: getScores returns [] when no file_points configured', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Note', -2);
    assert.deepEqual(store.getScores('1', '1'), []);
  } finally { cleanup(p); }
});

test('commentStore: getScores sums point deltas per repo and file', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Error A', -3);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 20, 'Error B', -2);
    const scores = store.getScores('1', '1');
    assert.equal(scores.length, 1);
    assert.equal(scores[0].repo, 'hw1-alice');
    assert.equal(scores[0].file_path, 'Foo.java');
    assert.equal(scores[0].delta, -5);
  } finally { cleanup(p); }
});

test('commentStore: getScores excludes comments with null points', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'No points comment', null);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 20, 'With points', -5);
    const scores = store.getScores('1', '1');
    assert.equal(scores[0].delta, -5);
  } finally { cleanup(p); }
});

test('commentStore: getScores excludes files not in file_points', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Scored file', -3);
    store.addComment('1', '1', 'hw1-alice', 'Bar.java', 5,  'Unscored file', -5);
    const scores = store.getScores('1', '1');
    assert.equal(scores.length, 1);
    assert.equal(scores[0].file_path, 'Foo.java');
  } finally { cleanup(p); }
});

test('commentStore: getScores returns separate rows per repo', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Same comment', -2);
    store.addComment('1', '1', 'hw1-bob',   'Foo.java', 15, 'Same comment', -2);
    const scores = store.getScores('1', '1');
    assert.equal(scores.length, 2);
    const repos = scores.map(s => s.repo).sort();
    assert.deepEqual(repos, ['hw1-alice', 'hw1-bob']);
  } finally { cleanup(p); }
});

// ── getAllCommentsByRepo ────────────────────────────────────────────────────────

test('commentStore: getAllCommentsByRepo returns [] when no comments', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    assert.deepEqual(store.getAllCommentsByRepo('1', '1'), []);
  } finally { cleanup(p); }
});

test('commentStore: getAllCommentsByRepo returns all comments with repo/file info', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Note A', -1);
    store.addComment('1', '1', 'hw1-bob',   'Bar.java', 5,  'Note B', null);
    const all = store.getAllCommentsByRepo('1', '1');
    assert.equal(all.length, 2);
    assert.ok(all.find(c => c.repo === 'hw1-alice' && c.file_path === 'Foo.java'));
    assert.ok(all.find(c => c.repo === 'hw1-bob'   && c.file_path === 'Bar.java'));
  } finally { cleanup(p); }
});

// ── feedback pushes ────────────────────────────────────────────────────────────

test('commentStore: getFeedbackPush returns null when no push recorded', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    assert.equal(store.getFeedbackPush('1', '1', 'hw1-alice'), null);
  } finally { cleanup(p); }
});

test('commentStore: recordFeedbackPush and getFeedbackPush round-trips', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.recordFeedbackPush('1', '1', 'hw1-alice', '2026-06-10 12:00:00', 'https://github.com/pr/1', 42);
    const push = store.getFeedbackPush('1', '1', 'hw1-alice');
    assert.ok(push);
    assert.equal(push.pushed_at, '2026-06-10 12:00:00');
    assert.equal(push.review_url, 'https://github.com/pr/1');
    assert.equal(push.pr_number, 42);
  } finally { cleanup(p); }
});

test('commentStore: recordFeedbackPush updates existing push record', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.recordFeedbackPush('1', '1', 'hw1-alice', '2026-06-10 12:00:00', 'https://github.com/pr/1', 42);
    store.recordFeedbackPush('1', '1', 'hw1-alice', '2026-06-11 08:00:00', 'https://github.com/pr/2', 43);
    const push = store.getFeedbackPush('1', '1', 'hw1-alice');
    assert.equal(push.pushed_at, '2026-06-11 08:00:00');
    assert.equal(push.pr_number, 43);
  } finally { cleanup(p); }
});

test('commentStore: getFeedbackPushes returns all repos for assignment', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.recordFeedbackPush('1', '1', 'hw1-alice', '2026-06-10 12:00:00', null, 1);
    store.recordFeedbackPush('1', '1', 'hw1-bob',   '2026-06-10 13:00:00', null, 2);
    const pushes = store.getFeedbackPushes('1', '1');
    assert.equal(pushes.length, 2);
    const repos = pushes.map(p => p.repo).sort();
    assert.deepEqual(repos, ['hw1-alice', 'hw1-bob']);
  } finally { cleanup(p); }
});

// ── deleteByAssignment ─────────────────────────────────────────────────────────

test('commentStore: deleteByAssignment removes all comments and file points', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Note', -1);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.deleteByAssignment('1', '1');
    assert.deepEqual(store.listComments('1', '1', 'hw1-alice', 'Foo.java'), []);
    assert.deepEqual(store.getFilePoints('1', '1'), []);
  } finally { cleanup(p); }
});

test('commentStore: deleteByAssignment does not affect other assignments', () => {
  const p = tmpDb();
  try {
    const store = makeCommentStore(p);
    store.addComment('1', '1', 'hw1-alice', 'Foo.java', 10, 'Note', null);
    store.addComment('1', '2', 'hw2-alice', 'Bar.java', 5, 'Other', null);
    store.setFilePoints('1', '1', 'Foo.java', 20);
    store.setFilePoints('1', '2', 'Bar.java', 10);
    store.deleteByAssignment('1', '1');
    assert.equal(store.listComments('1', '2', 'hw2-alice', 'Bar.java').length, 1);
    assert.equal(store.getFilePoints('1', '2').length, 1);
  } finally { cleanup(p); }
});
