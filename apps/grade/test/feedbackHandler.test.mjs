import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFeedbackReview, parseDiffRightLines, FeedbackHandler } from '../server/handlers/feedbackHandler.mjs';

// ── parseDiffRightLines ────────────────────────────────────────────────────────

test('parseDiffRightLines: returns empty set for null/empty patch', () => {
  assert.deepEqual([...parseDiffRightLines(null)], []);
  assert.deepEqual([...parseDiffRightLines('')], []);
});

test('parseDiffRightLines: includes added lines (+ prefix)', () => {
  const patch = `@@ -1,2 +1,3 @@
 context line
+added line
 another context`;
  const lines = parseDiffRightLines(patch);
  assert.ok(lines.has(1), 'context line 1 should be included');
  assert.ok(lines.has(2), 'added line 2 should be included');
  assert.ok(lines.has(3), 'context line 3 should be included');
});

test('parseDiffRightLines: deletion does not advance right-side line counter', () => {
  // Left side: line1=deleted, line2=kept. Right side: line1=kept (deletion not counted).
  const patch = `@@ -1,2 +1,1 @@
-deleted line
 kept line`;
  const lines = parseDiffRightLines(patch);
  assert.equal(lines.size, 1);
  assert.ok(lines.has(1), 'context line after deletion lands at right-side 1');
});

test('parseDiffRightLines: handles multi-hunk diff correctly', () => {
  const patch = `@@ -1,3 +1,3 @@
 line1
-old
+new
 line3
@@ -10,2 +10,2 @@
 line10
+line11added`;
  const lines = parseDiffRightLines(patch);
  assert.ok(lines.has(1));
  assert.ok(lines.has(2));
  assert.ok(lines.has(3));
  assert.ok(lines.has(10));
  assert.ok(lines.has(11));
});

test('parseDiffRightLines: correctly tracks right-side line numbers across hunks', () => {
  const patch = `@@ -5,2 +5,2 @@
 context
+added at 6`;
  const lines = parseDiffRightLines(patch);
  assert.ok(lines.has(5), 'context line at right-side 5');
  assert.ok(lines.has(6), 'added line at right-side 6');
});

// ── buildFeedbackReview ────────────────────────────────────────────────────────

test('buildFeedbackReview: first push with no comments shows "No comments recorded"', () => {
  const { body, inlineComments } = buildFeedbackReview({}, null, new Map(), null, false, null);
  assert.match(body, /## Grading Feedback/);
  assert.match(body, /No comments recorded/);
  assert.deepEqual(inlineComments, []);
});

test('buildFeedbackReview: names the grader under the header', () => {
  const { body } = buildFeedbackReview({}, null, new Map(), null, false, null, 'Kshitijrb12');
  assert.ok(body.startsWith('## Grading Feedback\n\n_Graded by Kshitijrb12_\n\n'));
});

test('buildFeedbackReview: omits the grader line when no grader is known', () => {
  const { body } = buildFeedbackReview({}, null, new Map(), null, false, null);
  assert.ok(!body.includes('Graded by'));
});

test('buildFeedbackReview: re-push uses "Updated Grading Feedback" header', () => {
  const { body } = buildFeedbackReview({}, {}, new Map(), '2026-06-10 12:00:00', false, null);
  assert.match(body, /## Updated Grading Feedback/);
});

test('buildFeedbackReview: includes score table when filePointsMap has entries', () => {
  const filePointsMap = new Map([['Foo.java', { total_points: 20 }]]);
  const allComments = { 'Foo.java': [{ body: 'Note', points: -3, line_number: 10 }] };
  const { body } = buildFeedbackReview(allComments, null, filePointsMap, null, true, null);
  assert.match(body, /Points Summary/);
  assert.match(body, /17\/20/);
  assert.match(body, /Total/);
});

test('buildFeedbackReview: omits score table when includeScoreTable is false', () => {
  const filePointsMap = new Map([['Foo.java', { total_points: 20 }]]);
  const { body } = buildFeedbackReview({}, null, filePointsMap, null, false, null);
  assert.ok(!body.includes('Points Summary'));
});

test('buildFeedbackReview: comment on line in diff becomes inline comment', () => {
  const allComments = { 'Foo.java': [{ body: 'Needs work', points: -2, line_number: 10 }] };
  const diffLines = new Map([['Foo.java', new Set([10])]]);
  const { body, inlineComments } = buildFeedbackReview(allComments, null, new Map(), null, false, diffLines);
  assert.equal(inlineComments.length, 1);
  assert.equal(inlineComments[0].path, 'Foo.java');
  assert.equal(inlineComments[0].line, 10);
  assert.equal(inlineComments[0].side, 'RIGHT');
  assert.match(inlineComments[0].body, /Needs work/);
  assert.match(inlineComments[0].body, /-2 pts/);
});

test('buildFeedbackReview: comment not in diff goes to review body', () => {
  const allComments = { 'Foo.java': [{ body: 'Body-only note', points: null, line_number: 99 }] };
  const diffLines = new Map([['Foo.java', new Set([1, 2, 3])]]);
  const { body, inlineComments } = buildFeedbackReview(allComments, null, new Map(), null, false, diffLines);
  assert.equal(inlineComments.length, 0);
  assert.match(body, /Body-only note/);
  assert.match(body, /Line 99/);
});

test('buildFeedbackReview: null diffLinesByFile puts all comments in body', () => {
  const allComments = { 'Foo.java': [{ body: 'All in body', points: -1, line_number: 5 }] };
  const { body, inlineComments } = buildFeedbackReview(allComments, null, new Map(), null, false, null);
  assert.equal(inlineComments.length, 0);
  assert.match(body, /All in body/);
});

test('buildFeedbackReview: re-push with newComments only shows new comments', () => {
  const allComments = {
    'Foo.java': [
      { body: 'Old comment', points: -1, line_number: 5 },
      { body: 'New comment', points: -2, line_number: 10 },
    ],
  };
  const newComments = {
    'Foo.java': [{ body: 'New comment', points: -2, line_number: 10 }],
  };
  const { body } = buildFeedbackReview(allComments, newComments, new Map(), '2026-06-10 12:00:00', false, null);
  assert.match(body, /New comment/);
  assert.ok(!body.includes('Old comment'), 'old comment should not appear in body');
});

test('buildFeedbackReview: point labels formatted with sign', () => {
  const allComments = {
    'Foo.java': [
      { body: 'Deduction', points: -3, line_number: 1 },
      { body: 'Bonus', points: 2, line_number: 2 },
    ],
  };
  const { body } = buildFeedbackReview(allComments, null, new Map(), null, false, null);
  assert.match(body, /-3 pts/);
  assert.match(body, /\+2 pts/);
});

test('buildFeedbackReview: score table shows correct totals across multiple files', () => {
  const filePointsMap = new Map([['Foo.java', { total_points: 20 }], ['Bar.java', { total_points: 10 }]]);
  const allComments = {
    'Foo.java': [{ body: 'Error', points: -5, line_number: 1 }],
    'Bar.java': [{ body: 'Nice', points: 0, line_number: 1 }],
  };
  const { body } = buildFeedbackReview(allComments, null, filePointsMap, null, true, null);
  assert.match(body, /15\/20/);
  assert.match(body, /10\/10/);
  assert.match(body, /25\/30/);
});

test('buildFeedbackReview: extra-credit file adds to the total without raising the max', () => {
  const filePointsMap = new Map([
    ['q1.md', { total_points: 10, extra_credit: false }],
    ['q2_extra.md', { total_points: 5, extra_credit: true }],
  ]);
  const allComments = {
    'q1.md': [{ body: 'Off by one', points: -2, line_number: 1 }],
    'q2_extra.md': [{ body: 'Correct approach', points: 3, line_number: 1 }],
  };
  const { body } = buildFeedbackReview(allComments, null, filePointsMap, null, true, null);
  assert.match(body, /\| q1\.md \| 8\/10 \|/);
  assert.match(body, /\| q2_extra\.md \(extra credit\) \| 3\/5 \|/);
  assert.match(body, /\*\*11\/10\*\*/);
  assert.match(body, /includes 3 extra-credit points/);
});

test('buildFeedbackReview: ungraded extra-credit file scores 0 and adds no note', () => {
  const filePointsMap = new Map([
    ['q1.md', { total_points: 10, extra_credit: false }],
    ['q2_extra.md', { total_points: 5, extra_credit: true }],
  ]);
  const { body } = buildFeedbackReview({}, null, filePointsMap, null, true, null);
  assert.match(body, /q2_extra\.md \(extra credit\) \| 0\/5/);
  assert.match(body, /\*\*10\/10\*\*/);
  assert.ok(!body.includes('extra-credit point'));
});

test('buildFeedbackReview: score table shows "No scored files" when filePointsMap empty', () => {
  const { body } = buildFeedbackReview({}, null, new Map(), null, true, null);
  assert.match(body, /No scored files configured/);
});

test('buildFeedbackReview: section labelled "Additional Comments" when mix of inline and body', () => {
  const allComments = {
    'Foo.java': [
      { body: 'On diff', points: null, line_number: 5 },
      { body: 'Off diff', points: null, line_number: 99 },
    ],
  };
  const diffLines = new Map([['Foo.java', new Set([5])]]);
  const { body, inlineComments } = buildFeedbackReview(allComments, null, new Map(), null, false, diffLines);
  assert.equal(inlineComments.length, 1);
  assert.match(body, /Additional Comments/);
});

// ── _ensureFeedbackPR ──────────────────────────────────────────────────────────

// routes: { 'METHOD path': responseBody | (body) => responseBody }; unmatched requests 404.
function mockGithub(t, routes) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const key = `${opts.method ?? 'GET'} ${new URL(url).pathname}${new URL(url).search}`;
    calls.push({ key, body: opts.body ? JSON.parse(opts.body) : undefined });
    const match = Object.keys(routes).find(k => key.startsWith(k));
    if (!match) return new Response('{}', { status: 404 });
    const r = routes[match];
    return Response.json(typeof r === 'function' ? r(JSON.parse(opts.body ?? 'null')) : r);
  });
  return calls;
}

const handler = () => new FeedbackHandler({ hwUrl: '', githubToken: 't', cookiePat: /x/, commentStore: null });

test('_ensureFeedbackPR: reuses stored PR while it is open', async (t) => {
  const calls = mockGithub(t, { 'GET /repos/o/r/pulls/1': { state: 'open' } });
  assert.equal(await handler()._ensureFeedbackPR('o', 'r', 1), 1);
  assert.equal(calls.length, 1);
});

test('_ensureFeedbackPR: falls back to another open Feedback PR when stored one was merged', async (t) => {
  mockGithub(t, {
    'GET /repos/o/r/pulls/1': { state: 'closed' },
    'GET /repos/o/r/pulls?state=open': [{ number: 2, title: 'Feedback' }],
  });
  assert.equal(await handler()._ensureFeedbackPR('o', 'r', 1), 2);
});

test('_ensureFeedbackPR: opens a new Feedback PR from default branch into questions', async (t) => {
  const calls = mockGithub(t, {
    'GET /repos/o/r/pulls?state=open': [],
    'GET /repos/o/r': { default_branch: 'main' },
    'POST /repos/o/r/pulls': { number: 3 },
  });
  assert.equal(await handler()._ensureFeedbackPR('o', 'r', null), 3);
  const post = calls.find(c => c.key.startsWith('POST'));
  assert.deepEqual({ ...post.body, body: undefined }, { title: 'Feedback', head: 'main', base: 'questions', body: undefined });
});

test('_ensureFeedbackPR: returns null when GitHub refuses to open a PR', async (t) => {
  mockGithub(t, {
    'GET /repos/o/r/pulls?state=open': [],
    'GET /repos/o/r': { default_branch: 'main' },
  });
  assert.equal(await handler()._ensureFeedbackPR('o', 'r', null), null);
});
