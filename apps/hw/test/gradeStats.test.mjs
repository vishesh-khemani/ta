import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, binGpas, niceAxis, GPA_BINS, classStats, percentileOf, MIN_CLASS_SIZE } from '../public/grades/stats.js';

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

test('classStats: mean, median and quartiles, nothing identifying', () => {
  assert.deepEqual(classStats([10, 20, 30, 40, 50, null]), { n: 5, hidden: false, mean: 30, median: 30, q1: 20, q3: 40 });
  assert.deepEqual(classStats([1, 2, 3, 4]), { n: 4, hidden: true });
  assert.equal(MIN_CLASS_SIZE, 5);
  assert.equal(classStats([1, 2], 2).hidden, false);
  // Interpolates between neighbours.
  assert.equal(classStats([0, 10, 20, 30, 40, 50]).q1, 12.5);
});

test('percentileOf: share below, ties counted as half', () => {
  assert.equal(percentileOf(30, [10, 20, 30, 40]), 62.5);
  assert.equal(percentileOf(10, [10, 10]), 50);
  assert.equal(percentileOf(null, [1, 2]), null);
  assert.equal(percentileOf(5, [null]), null);
});
