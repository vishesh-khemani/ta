import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorkspaceClipboard, normalizeClip, MAX_FREE_PASTE } from '../public/workspace/clipboard.js';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, String(v)); },
    data,
  };
}

const CODE = 'for (int i = 0; i < n; i++) {\n  total += values[i];\n}';

test('clipboard: short pastes are always allowed', () => {
  const clip = makeWorkspaceClipboard(1, memoryStorage());
  assert.equal(clip.isAllowed('x'.repeat(MAX_FREE_PASTE)), true);
  assert.equal(clip.isAllowed('x'.repeat(MAX_FREE_PASTE + 1)), false);
});

test('clipboard: text copied in the workspace may be pasted back, whole or in part', () => {
  const clip = makeWorkspaceClipboard(1, memoryStorage());
  assert.equal(clip.isAllowed(CODE), false);
  clip.record(CODE);
  assert.equal(clip.isAllowed(CODE), true);
  assert.equal(clip.isAllowed('for (int i = 0; i < n; i++) {\n  total += values[i];'), true);
  assert.equal(clip.isAllowed(`${CODE}\nreturn total;`), false);
});

test('clipboard: line endings, nbsp and trailing whitespace do not matter', () => {
  const clip = makeWorkspaceClipboard(1, memoryStorage());
  clip.record(CODE.replace(/\n/g, '\r\n').replace('  total', '  total'));
  assert.equal(clip.isAllowed(`${CODE.replace(/\n/g, '   \n')}\n\n`), true);
  assert.equal(normalizeClip(' a \r\n b \r\n'), 'a\n b');
});

test('clipboard: entries are per assignment and capped', () => {
  const storage = memoryStorage();
  const one = makeWorkspaceClipboard(1, storage);
  const two = makeWorkspaceClipboard(2, storage);
  one.record(CODE);
  assert.equal(two.isAllowed(CODE), false);
  for (let i = 0; i < 25; i++) one.record(`${CODE} // ${i}`);
  assert.equal(JSON.parse(storage.data.get('hw-clip:1')).length, 20);
  assert.equal(one.isAllowed(`${CODE} // 24`), true);
  assert.equal(one.isAllowed(`${CODE} // 0`), false);
});

test('clipboard: broken or missing storage blocks long pastes instead of throwing', () => {
  const broken = { getItem: () => '{not json', setItem: () => { throw new Error('quota'); } };
  const clip = makeWorkspaceClipboard(1, broken);
  clip.record(CODE);
  assert.equal(clip.isAllowed(CODE), false);
  assert.equal(makeWorkspaceClipboard(1, undefined).isAllowed(CODE), false);
});
