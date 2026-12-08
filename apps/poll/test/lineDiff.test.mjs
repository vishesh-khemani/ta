import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines } from '../public/poll/lineDiff.js';

const types = d => d.map(l => `${l.type[0]}:${l.text}`);

test('unchanged answer is all same', () => {
  assert.deepEqual(types(diffLines('a\nb', 'a\nb')), ['s:a', 's:b']);
});

test('marks added and removed lines', () => {
  assert.deepEqual(
    types(diffLines('def add(a, b):\n    pass', 'def add(a, b):\n    return a + b')),
    ['s:def add(a, b):', 'r:    pass', 'a:    return a + b'],
  );
});

test('inserted lines in the middle keep surrounding lines same', () => {
  assert.deepEqual(types(diffLines('a\nc', 'a\nb\nc')), ['s:a', 'a:b', 's:c']);
});

test('ignores trailing whitespace and the starter\'s surrounding blank lines', () => {
  assert.deepEqual(types(diffLines('\na  \nb\n\n', 'a\nb')), ['s:a', 's:b']);
});

test('handles CRLF line endings', () => {
  assert.deepEqual(types(diffLines('a\r\nb', 'a\nb')), ['s:a', 's:b']);
});

test('leaves out removed blank lines, like the skeleton line a student types over', () => {
  assert.deepEqual(
    types(diffLines('int main() {\n  \n  return 0;\n}', 'int main() {\n  f();\n  return 0;\n}')),
    ['s:int main() {', 'a:  f();', 's:  return 0;', 's:}'],
  );
});
