import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines } from '../public/workspace/lineDiff.js';

test('unchanged text has no marks', () => {
  assert.deepEqual(diffLines('a\nb\n', 'a\nb\n'), { marks: [], added: 0, removed: 0 });
});

test('inserted lines are added', () => {
  assert.deepEqual(diffLines('a\nc', 'a\nb1\nb2\nc'), {
    marks: [{ line: 1, type: 'added' }, { line: 2, type: 'added' }], added: 2, removed: 0,
  });
});

test('replaced lines are modified, and the first carries what they replaced', () => {
  assert.deepEqual(diffLines('a\n  pass\nc', 'a\n  return x;\n  // done\nc'), {
    marks: [{ line: 1, type: 'modified', removed: ['  pass'] }, { line: 2, type: 'modified' }], added: 2, removed: 1,
  });
});

test('deleted lines mark the line below, or the last line when at the end', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nc').marks, [{ line: 1, type: 'deleted', below: false, removed: ['b'] }]);
  assert.deepEqual(diffLines('a\nb\nc', 'a\nb').marks, [{ line: 1, type: 'deleted', below: true, removed: ['c'] }]);
});

test('separate changes stay separate', () => {
  const { marks } = diffLines('1\n2\n3\n4\n5', '1\nX\n3\n4\n5\n6');
  assert.deepEqual(marks, [{ line: 1, type: 'modified', removed: ['2'] }, { line: 5, type: 'added' }]);
});

test('a file missing from the base is all added', () => {
  assert.deepEqual(diffLines(null, 'a\nb'), {
    marks: [{ line: 0, type: 'added' }, { line: 1, type: 'added' }], added: 2, removed: 0,
  });
});

test('CRLF and LF compare equal', () => {
  assert.deepEqual(diffLines('a\r\nb', 'a\nb').marks, []);
});

test('emptying a file has nowhere to mark but still counts', () => {
  assert.deepEqual(diffLines('a\nb', ''), { marks: [{ line: 0, type: 'modified', removed: ['a', 'b'] }], added: 1, removed: 2 });
});
