import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDropRules, computeGrades } from '../server/gradebook.mjs';
import { gpaFor, validThresholds } from '../public/grades/gpa.js';
import { parseCanvasCourseId } from '../server/canvasCourseId.mjs';

const item = (assignmentId, score, possible) => ({ assignmentId: String(assignmentId), score, possible });
const ids = items => items.map(i => i.assignmentId).sort();

// gpaFor

test('gpaFor: the thresholds map to 2.0 and 4.0, linear between', () => {
  assert.equal(gpaFor(70, 70, 95), 2);
  assert.equal(gpaFor(95, 70, 95), 4);
  assert.equal(gpaFor(90, 70, 95), 3.6);
  assert.equal(gpaFor(82.5, 70, 95), 3);
});

test('gpaFor: caps at 4.0 and rounds to the nearest tenth', () => {
  assert.equal(gpaFor(100, 70, 95), 4);
  assert.equal(gpaFor(120, 70, 95), 4);
  assert.equal(gpaFor(80.6, 70, 90), 3.1); // 3.06
  assert.equal(gpaFor(80.4, 70, 90), 3);   // 3.04
  assert.equal(gpaFor(79.5, 70, 90), 3);   // 2.95 rounds up despite floating point
});

test('gpaFor: below the 2.0 cutoff the line continues, and under 0.7 is 0.0', () => {
  assert.equal(gpaFor(60, 70, 90), 1);
  assert.equal(gpaFor(57, 70, 90), 0.7);
  assert.equal(gpaFor(56, 70, 90), 0);  // 0.6
  assert.equal(gpaFor(0, 70, 90), 0);
});

test('gpaFor: null without a percent or with bad thresholds', () => {
  assert.equal(gpaFor(null, 70, 90), null);
  assert.equal(gpaFor(80, null, 90), null);
  assert.equal(gpaFor(80, 90, 90), null);
  assert.equal(gpaFor(80, 95, 70), null);
  assert.equal(validThresholds(70, 95), true);
  assert.equal(validThresholds(95, 70), false);
});

// parseCanvasCourseId

test('parseCanvasCourseId: takes an id or a Canvas course link', () => {
  assert.equal(parseCanvasCourseId(' 12345 '), '12345');
  assert.equal(parseCanvasCourseId('https://canvas.example.edu/courses/987/gradebook'), '987');
  assert.equal(parseCanvasCourseId(''), null);
  assert.equal(parseCanvasCourseId('abc'), undefined);
});

// applyDropRules

test('applyDropRules: no rules keeps everything', () => {
  const items = [item(1, 5, 10), item(2, 10, 10)];
  assert.deepEqual(applyDropRules(items, {}), items);
});

test('applyDropRules: drop_lowest drops the score that hurts most, not the smallest score', () => {
  // The smallest raw score is 2 (on item 1), but dropping item 2 is best:
  // keep {1, 3}: 12/12 = 100%; keep {2, 3}: 60/110 ≈ 54.5%; keep {1, 2}: 52/102 ≈ 51%.
  const items = [item(1, 2, 2), item(2, 50, 100), item(3, 10, 10)];
  assert.deepEqual(ids(applyDropRules(items, { drop_lowest: 1 })), ['1', '3']);
});

test('applyDropRules: point values matter (Canvas keeps the best total ratio)', () => {
  // Lowest percentage is 3 (0/1), but dropping the big 60/100 gives a better ratio:
  // keep {1, 3}: 10/11 ≈ 90.9%; keep {1, 2}: 70/110 ≈ 63.6%.
  const items = [item(1, 10, 10), item(2, 60, 100), item(3, 0, 1)];
  assert.deepEqual(ids(applyDropRules(items, { drop_lowest: 1 })), ['1', '3']);
});

test('applyDropRules: never_drop items stay, drop_highest removes the best', () => {
  const items = [item(1, 10, 10), item(2, 5, 10), item(3, 0, 10)];
  assert.deepEqual(ids(applyDropRules(items, { drop_lowest: 1, never_drop: [3] })), ['1', '3']);
  assert.deepEqual(ids(applyDropRules(items, { drop_highest: 1 })), ['2', '3']);
});

test('applyDropRules: never drops every score', () => {
  const items = [item(1, 3, 10), item(2, 5, 10)];
  assert.deepEqual(ids(applyDropRules(items, { drop_lowest: 5 })), ['2']);
  assert.deepEqual(applyDropRules([], { drop_lowest: 2 }), []);
});

// computeGrades

const GROUPS = [
  { id: 1, name: 'Homework', group_weight: 60, rules: {}, assignments: [
    { id: 11, points_possible: 10 },
    { id: 12, points_possible: 10 },
    { id: 13, points_possible: 10, published: false },
    { id: 14, points_possible: 10, omit_from_final_grade: true },
  ] },
  { id: 2, name: 'Exams', group_weight: 40, rules: {}, assignments: [
    { id: 21, points_possible: 100 },
    { id: 22, points_possible: 100, grading_type: 'not_graded' },
  ] },
  { id: 3, name: 'Empty', group_weight: 0, rules: {}, assignments: [] },
];

test('computeGrades: weighted groups, leaving out ungraded, excused and non-counting work', () => {
  const submissionsByUser = new Map([
    ['7', [
      { assignment_id: 11, score: 8 },
      { assignment_id: 12, score: null },             // not graded yet
      { assignment_id: 13, score: 0 },                // unpublished
      { assignment_id: 14, score: 0 },                // omitted from final grade
      { assignment_id: 21, score: 90 },
      { assignment_id: 22, score: 0 },                // not graded type
    ]],
    ['8', [
      { assignment_id: 11, score: 10 },
      { assignment_id: 12, score: 0, excused: true },
    ]],
  ]);
  const grades = computeGrades({ groups: GROUPS, weighted: true, userIds: ['7', '8', '9'], submissionsByUser });

  assert.deepEqual(grades.get('7').groups, { 1: 80, 2: 90, 3: null });
  assert.equal(grades.get('7').total, (60 * 80 + 40 * 90) / 100);
  // Only homework is graded: the total re-normalizes over groups with work.
  assert.deepEqual(grades.get('8').groups, { 1: 100, 2: null, 3: null });
  assert.equal(grades.get('8').total, 100);
  // No submissions at all.
  assert.deepEqual(grades.get('9'), { groups: { 1: null, 2: null, 3: null }, total: null });
});

test('computeGrades: unweighted totals are points earned over points possible', () => {
  const submissionsByUser = new Map([['7', [
    { assignment_id: 11, score: 8 },
    { assignment_id: 12, score: 6 },
    { assignment_id: 21, score: 50 },
  ]]]);
  const grades = computeGrades({ groups: GROUPS, weighted: false, userIds: ['7'], submissionsByUser });
  assert.equal(grades.get('7').groups[1], 70);
  assert.equal(grades.get('7').total, (100 * 64) / 120);
});

test('computeGrades: applies a group\'s drop rules', () => {
  const groups = [{ id: 1, group_weight: 100, rules: { drop_lowest: 1 }, assignments: [
    { id: 11, points_possible: 10 }, { id: 12, points_possible: 10 }, { id: 13, points_possible: 10 },
  ] }];
  const submissionsByUser = new Map([['7', [
    { assignment_id: 11, score: 10 }, { assignment_id: 12, score: 2 }, { assignment_id: 13, score: 8 },
  ]]]);
  const grades = computeGrades({ groups, weighted: true, userIds: ['7'], submissionsByUser });
  assert.equal(grades.get('7').groups[1], 90);
});

test('computeGrades: postedOnly leaves out scores not yet posted to students', () => {
  const groups = [{ id: 1, group_weight: 100, rules: {}, assignments: [{ id: 11, points_possible: 10 }, { id: 12, points_possible: 10 }] }];
  const submissionsByUser = new Map([['1', [
    { assignment_id: 11, score: 10, posted_at: '2026-10-01T00:00:00Z' },
    { assignment_id: 12, score: 0, posted_at: null },
  ]]]);
  const all = computeGrades({ groups, weighted: true, userIds: ['1'], submissionsByUser });
  const posted = computeGrades({ groups, weighted: true, userIds: ['1'], submissionsByUser, postedOnly: true });
  assert.equal(all.get('1').total, 50);
  assert.equal(posted.get('1').total, 100);
});
