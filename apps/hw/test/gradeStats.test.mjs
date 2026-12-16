import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, binGpas, niceAxis, GPA_BINS } from '../public/admin/courses/course/grades/stats.js';

test('summarize: mean, median, population SD and range, skipping blanks', () => {
  assert.deepEqual(summarize([90, null, 70, 80, undefined]), { n: 3, mean: 80, median: 80, sd: Math.sqrt(200 / 3), min: 70, max: 90 });
  assert.equal(summarize([1, 2, 3, 4]).median, 2.5);
  assert.deepEqual(summarize([5]), { n: 1, mean: 5, median: 5, sd: 0, min: 5, max: 5 });
  assert.deepEqual(summarize([null]), { n: 0, mean: null, median: null, sd: null, min: null, max: null });
});

test('binGpas: every GPA the scale can produce lands in exactly one band', () => {
  const scale = [0, ...Array.from({ length: 34 }, (_, i) => Math.round((0.7 + i * 0.1) * 10) / 10)];
  const bins = binGpas(scale);
  assert.equal(bins.reduce((a, b) => a + b.count, 0), scale.length);
  assert.deepEqual(bins.map(b => b.count), [1, 3, 5, 5, 5, 5, 5, 5, 1]);
  assert.deepEqual(bins.map(b => b.label), GPA_BINS.map(b => b.label));
});

test('binGpas: band edges, floating point noise and blanks', () => {
  const counts = binGpas([1.4, 1.5, 0.1 * 14, 3.9, 4, null]).map(b => b.count);
  assert.deepEqual(counts, [0, 0, 2, 1, 0, 0, 0, 1, 1]);
});

test('niceAxis: a round maximum with whole-number steps', () => {
  assert.deepEqual(niceAxis(0), { max: 1, step: 1 });
  assert.deepEqual(niceAxis(3), { max: 3, step: 1 });
  assert.deepEqual(niceAxis(7), { max: 8, step: 2 });
  assert.deepEqual(niceAxis(13), { max: 15, step: 5 });
  assert.deepEqual(niceAxis(42), { max: 60, step: 20 }); // at most 4 steps
});
