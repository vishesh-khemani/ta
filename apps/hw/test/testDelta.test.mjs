import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDelta, summarize } from '../server/testDelta.mjs';

function results(cases) {
  return { packages: [{ name: 'hw', suites: [{ name: 'Q1Test', cases: Object.entries(cases).map(([name, status]) => ({ name, status })) }] }] };
}

test('summarize counts passing cases', () => {
  assert.deepEqual(summarize(results({ a: 'passed', b: 'failed', c: 'error' })), { passed: 1, total: 3 });
  assert.deepEqual(summarize(null), { passed: 0, total: 0 });
});

test('first run lists failures as still failing and has no previous count', () => {
  const d = testDelta(null, results({ a: 'passed', b: 'failed' }));
  assert.equal(d.previousPassed, null);
  assert.deepEqual(d.stillFailing, ['hw/Q1Test/b']);
  assert.deepEqual(d.newTests, []);
});

test('classifies transitions between runs', () => {
  const prev = results({ a: 'failed', b: 'passed', c: 'failed', d: 'error' });
  const cur = results({ a: 'passed', b: 'failed', c: 'error', d: 'passed', e: 'failed', f: 'skipped' });
  const d = testDelta(prev, cur);
  assert.deepEqual(d.newlyPassing, ['hw/Q1Test/a', 'hw/Q1Test/d']);
  assert.deepEqual(d.newlyFailing, ['hw/Q1Test/b']);
  assert.deepEqual(d.stillFailing, ['hw/Q1Test/c', 'hw/Q1Test/e']);
  assert.deepEqual(d.newTests, ['hw/Q1Test/e', 'hw/Q1Test/f']);
  assert.equal(d.previousPassed, 1);
  assert.equal(d.passed, 2);
});
