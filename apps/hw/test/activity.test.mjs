import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { saveDiff } from '../server/saveDiff.mjs';
import {
  THRESHOLDS, isUnexplainedSave, studentFlags, flagCounts, summarize, sumBuckets, classContext, isLowActiveTime,
} from '../server/activityFlags.mjs';
import { parseActivityRows } from '../server/handlers/api/workspaceHandler.mjs';
import { ActivityHandler } from '../server/handlers/api/activityHandler.mjs';
import { makeWorkspaceStore } from '../server/store/workspaceStore.mjs';
import { ActivityTracker } from '../public/workspace/activity.js';

// saveDiff

test('saveDiff counts characters, not whole lines', () => {
  const base = 'class A {\n  int f() {\n    return 1;\n  }\n}\n';
  assert.deepEqual(saveDiff(base, base), { added: 0, removed: 0 });
  assert.deepEqual(saveDiff(base, base.replace('return 1', 'return 12')), { added: 1, removed: 0 });
  assert.deepEqual(saveDiff(base, base.replace('return 1', 'return 2')), { added: 1, removed: 1 });
  assert.deepEqual(saveDiff(base, base.replace('    return 1;\n', '')), { added: 0, removed: 13 });
  assert.deepEqual(saveDiff('', 'x'.repeat(1000)), { added: 1000, removed: 0 });
  const method = '  int g() { return 2; }\n';
  // The new line's own newline separates lines, so it isn't counted.
  assert.equal(saveDiff(base, base.replace('  }\n}', `  }\n${method}}`)).added, method.length - 1);
});

// parseActivityRows

test('parseActivityRows buckets on the server clock, merges, clamps and drops non-editable files', () => {
  const now = Date.parse('2027-01-10T10:05:30.000Z');
  const editable = new Set(['src/A.java']);
  const rows = parseActivityRows({ rows: [
    { path: 'src/A.java', ago_ms: 10_000, typed: 20, paste: 100, max_paste: 100, changes: 4, active_ms: 9000 },
    { path: './src/A.java', ago_ms: 20_000, typed: 5, deleted: 3, changes: 1, blocked_pastes: 1, blocked_chars: 400 },
    { path: 'src/A.java', ago_ms: 90_000, typed: 1e9, active_ms: 1e9 }, // a minute and a half ago, absurd counts
    { path: 'src/A.java', ago_ms: 1e12, typed: -5, paste: 'lots' }, // too old: clamped to 2 minutes ago
    { path: 'src/B.java', typed: 50 },
    'junk',
  ] }, { now, editable });
  assert.deepEqual(rows.map(r => [r.bucket_start, r.typed_chars, r.paste_chars, r.deleted_chars, r.active_ms, r.blocked_pastes, r.changes]), [
    ['2027-01-10T10:05:00.000Z', 25, 100, 3, 9000, 1, 5],
    ['2027-01-10T10:04:00.000Z', 6000, 0, 0, 60_000, 0, 0],
    ['2027-01-10T10:03:00.000Z', 0, 0, 0, 0, 0, 0],
  ]);
  assert.throws(() => parseActivityRows({}, { now, editable }), { status: 400 });
  assert.throws(() => parseActivityRows({ rows: Array(201).fill({}) }, { now, editable }), { status: 413 });
});

// Flags

const save = (added, explained, at = '2027-01-10T10:00:00.000Z') => ({ file_path: 'A.java', saved_at: at, added_chars: added, removed_chars: 0, explained_chars: explained });
const bucket = (fields) => ({
  file_path: 'A.java', bucket_start: '2027-01-10T10:00:00.000Z', typed_chars: 0, paste_chars: 0, history_chars: 0,
  deleted_chars: 0, max_paste: 0, changes: 1, active_ms: 0, blocked_pastes: 0, blocked_chars: 0, ...fields,
});

test('a save is unexplained only when much more arrived than was typed', () => {
  assert.equal(isUnexplainedSave(save(1000, 1000)), false);
  assert.equal(isUnexplainedSave(save(1000, 0)), true);
  assert.equal(isUnexplainedSave(save(150, 0)), false, 'small saves are never flagged');
  assert.equal(isUnexplainedSave(save(2000, 1500)), false, 'a minority of the save');
  assert.equal(isUnexplainedSave(save(2000, 900)), true);
});

test('studentFlags lists each kind of flag, oldest first', () => {
  const flags = studentFlags(
    [
      bucket({ bucket_start: '2027-01-10T10:02:00.000Z', blocked_pastes: 2, blocked_chars: 900 }),
      bucket({ bucket_start: '2027-01-10T10:03:00.000Z', paste_chars: 800, max_paste: 600 }),
      bucket({ bucket_start: '2027-01-10T10:04:00.000Z', typed_chars: THRESHOLDS.typedPerMinute + 1 }),
      bucket({ bucket_start: '2027-01-10T10:05:00.000Z', typed_chars: 300, paste_chars: 200 }),
    ],
    [save(1000, 10, '2027-01-10T10:01:00.000Z'), save(100, 100, '2027-01-10T10:06:00.000Z')],
  );
  assert.deepEqual(flags.map(f => f.type), ['unexplained_insert', 'blocked_paste', 'large_paste', 'fast_typing']);
  assert.deepEqual(flags[0], { type: 'unexplained_insert', at: '2027-01-10T10:01:00.000Z', path: 'A.java', added: 1000, explained: 10 });
  assert.equal(flags[2].largest, 600);
});

test('summary, flag counts and the class context agree with the buckets', () => {
  const buckets = [bucket({ typed_chars: 100, active_ms: 60_000 }), bucket({ bucket_start: '2027-01-10T10:01:00.000Z', paste_chars: 700, blocked_pastes: 1 })];
  const saves = [save(1000, 100), save(50, 50)];
  const totals = sumBuckets(buckets);
  const summary = summarize(totals, saves);
  assert.equal(summary.typed_chars, 100);
  assert.equal(summary.paste_chars, 700);
  assert.equal(summary.added_chars, 1050);
  assert.equal(summary.unexplained_chars, 900);
  assert.equal(summary.first_at, '2027-01-10T10:00:00.000Z');
  assert.deepEqual(flagCounts(totals, saves), { unexplained_insert: 1, blocked_paste: 1, large_paste: true, fast_typing: false });
  assert.deepEqual(summarize(null, []).saves, 0);
  assert.equal(sumBuckets([]), null);
});

test('low active time needs a class of five and a typical amount of code', () => {
  const typical = { saves: 3, changes: 100, active_ms: 3_600_000, added_chars: 2000 };
  const quick = { saves: 1, changes: 3, active_ms: 120_000, added_chars: 2000 };
  assert.equal(classContext([typical, typical, typical, typical]), null);
  const context = classContext([typical, typical, typical, typical, quick]);
  assert.equal(context.students, 5);
  assert.equal(isLowActiveTime(quick, context), true);
  assert.equal(isLowActiveTime({ ...quick, added_chars: 100 }, context), false);
  assert.equal(isLowActiveTime(typical, context), false);
  assert.equal(isLowActiveTime(quick, null), false);
});

// ActivityTracker (browser side)

test('ActivityTracker counts by kind per file and minute, with capped active time', () => {
  let now = Date.parse('2027-01-10T10:00:10.000Z');
  const t = new ActivityTracker({ now: () => now });
  t.edit('A.java', { kind: 'typed', inserted: 1, removed: 0 });
  now += 2000;
  t.edit('A.java', { kind: 'typed', inserted: 1, removed: 1 });
  now += 120_000; // a long pause, into a later minute
  t.edit('A.java', { kind: 'paste', inserted: 300, removed: 0 });
  t.edit('A.java', { kind: 'other', inserted: 5000, removed: 0 });
  t.edit('B.java', { kind: 'history', inserted: 40, removed: 0 });
  t.blocked('B.java', { chars: 900 });
  assert.equal(t.pending, true);
  const rows = t.take();
  assert.equal(t.pending, false);
  assert.deepEqual(rows.map(r => [r.path, r.typed, r.paste, r.max_paste, r.history, r.deleted, r.changes, r.active_ms, r.blocked_pastes, r.blocked_chars]), [
    ['A.java', 2, 0, 0, 0, 1, 2, 2000, 0, 0],
    ['A.java', 0, 300, 300, 0, 0, 1, 30_000, 0, 0],
    ['B.java', 0, 0, 0, 40, 0, 1, 0, 1, 900],
  ]);
  // Since the start of each row's minute (10:00:00 and 10:02:00; now 10:02:12).
  assert.deepEqual(t.payload(rows).rows.map(r => r.ago_ms), [132_000, 12_000, 12_000]);
  t.putBack(rows);
  t.putBack(rows);
  assert.equal(t.take()[0].typed, 4);
});

// ActivityHandler (graders' endpoints)

function graderSetup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-activity-test-'));
  const store = makeWorkspaceStore(path.join(root, 'courses.db'));
  const handler = new ActivityHandler({
    getAssignment: id => (id === 7 ? { id: 7, course_id: 3 } : null),
    canGrade: (req, courseId) => req.user.github_username === 'ta' && courseId === 3,
    workspaceStore: store,
  });
  const row = fields => ({ ...bucket({}), ...fields });
  store.addActivity({ assignment_id: 7, github_user: 'alice', rows: [row({ typed_chars: 40, active_ms: 30_000 })] });
  store.recordSave({ assignment_id: 7, github_user: 'alice', file_path: 'A.java', added_chars: 30, removed_chars: 0 });
  store.recordSave({ assignment_id: 7, github_user: 'bob', file_path: 'A.java', added_chars: 1200, removed_chars: 0 });
  return { root, handler };
}

async function get(fn, url, user) {
  const res = { writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
  await fn({ url, user: { github_username: user } }, res);
  return res;
}

test('graders see a student\'s activity and flags; students and other courses get 403', async () => {
  const { root, handler } = graderSetup();
  try {
    let res = await get(handler.student(), '/api/assignments/7/activity?user=bob', 'ta');
    assert.equal(res.status, 200);
    assert.equal(res.body.summary.added_chars, 1200);
    assert.equal(res.body.saves[0].unexplained_chars, 1200);
    assert.deepEqual(res.body.flags.map(f => f.type), ['unexplained_insert']);
    res = await get(handler.student(), '/api/assignments/7/activity?user=alice', 'ta');
    assert.equal(res.body.summary.typed_chars, 40);
    assert.equal(res.body.saves[0].explained_chars, 40);
    assert.deepEqual(res.body.flags, []);
    for (const [url, user] of [['/api/assignments/7/activity?user=bob', 'bob'], ['/api/assignments/8/activity?user=bob', 'ta'], ['/api/assignments/7/activity-summary', 'alice']]) {
      const fn = url.includes('summary') ? handler.summary() : handler.student();
      assert.equal((await get(fn, url, user)).status, 403, `${user} ${url}`);
    }
    assert.equal((await get(handler.student(), '/api/assignments/7/activity', 'ta')).status, 400);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the summary lists every student with activity and their flag counts', async () => {
  const { root, handler } = graderSetup();
  try {
    const res = await get(handler.summary(), '/api/assignments/7/activity-summary', 'ta');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.students.map(s => [s.github_user, s.flags.unexplained_insert]), [['alice', 0], ['bob', 1]]);
    assert.equal(res.body.context, null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
