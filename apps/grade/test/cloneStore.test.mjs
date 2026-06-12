import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { makeCloneStore } from '../server/store/cloneStore.mjs';

function tmpDb() {
  return path.join(os.tmpdir(), `clone-test-${Math.random().toString(36).slice(2)}.db`);
}

function cleanup(p) {
  try { fs.unlinkSync(p); } catch { /* ignore */ }
}

// listCloned

test('cloneStore: listCloned returns [] when no repos recorded', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    assert.deepEqual(store.listCloned('1', '1'), []);
  } finally { cleanup(p); }
});

test('cloneStore: listCloned is scoped to courseId and assignmentId', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-alice']);
    store.recordCloned('1', '2', ['hw2-bob']);
    store.recordCloned('2', '1', ['hw1-carol']);
    assert.deepEqual(store.listCloned('1', '1').map(r => r.repo), ['hw1-alice']);
    assert.deepEqual(store.listCloned('1', '2').map(r => r.repo), ['hw2-bob']);
    assert.deepEqual(store.listCloned('2', '1').map(r => r.repo), ['hw1-carol']);
  } finally { cleanup(p); }
});

// recordCloned

test('cloneStore: recordCloned stores repos with cloned_at timestamp', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-alice', 'hw1-bob']);
    const results = store.listCloned('1', '1');
    assert.equal(results.length, 2);
    assert.ok(results[0].cloned_at, 'cloned_at should be set');
    assert.ok(results[1].cloned_at, 'cloned_at should be set');
  } finally { cleanup(p); }
});

test('cloneStore: listCloned returns repos sorted by name', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-zara', 'hw1-alice', 'hw1-mike']);
    assert.deepEqual(
      store.listCloned('1', '1').map(r => r.repo),
      ['hw1-alice', 'hw1-mike', 'hw1-zara'],
    );
  } finally { cleanup(p); }
});

test('cloneStore: recordCloned updates cloned_at when called again for same repo', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-alice']);
    const before = store.listCloned('1', '1')[0].cloned_at;
    store.recordCloned('1', '1', ['hw1-alice']);
    const after = store.listCloned('1', '1')[0].cloned_at;
    assert.ok(after >= before);
    assert.equal(store.listCloned('1', '1').length, 1);
  } finally { cleanup(p); }
});

test('cloneStore: recordCloned is a no-op for empty repos array', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', []);
    assert.deepEqual(store.listCloned('1', '1'), []);
  } finally { cleanup(p); }
});

// deleteCloned

test('cloneStore: deleteCloned removes a specific repo', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-alice', 'hw1-bob']);
    store.deleteCloned('1', '1', 'hw1-alice');
    assert.deepEqual(store.listCloned('1', '1').map(r => r.repo), ['hw1-bob']);
  } finally { cleanup(p); }
});

test('cloneStore: deleteCloned on non-existent repo is a no-op', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-alice']);
    assert.doesNotThrow(() => store.deleteCloned('1', '1', 'hw1-nobody'));
    assert.equal(store.listCloned('1', '1').length, 1);
  } finally { cleanup(p); }
});

test('cloneStore: deleteCloned does not affect other courses/assignments', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-alice']);
    store.recordCloned('1', '2', ['hw1-alice']);
    store.deleteCloned('1', '1', 'hw1-alice');
    assert.deepEqual(store.listCloned('1', '1'), []);
    assert.equal(store.listCloned('1', '2').length, 1);
  } finally { cleanup(p); }
});

// deleteByAssignment

test('cloneStore: deleteByAssignment removes all repos for assignment', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-alice', 'hw1-bob', 'hw1-carol']);
    store.deleteByAssignment('1', '1');
    assert.deepEqual(store.listCloned('1', '1'), []);
  } finally { cleanup(p); }
});

test('cloneStore: deleteByAssignment does not affect other assignments', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    store.recordCloned('1', '1', ['hw1-alice']);
    store.recordCloned('1', '2', ['hw2-bob']);
    store.deleteByAssignment('1', '1');
    assert.equal(store.listCloned('1', '2').length, 1);
  } finally { cleanup(p); }
});

test('cloneStore: deleteByAssignment on empty assignment is a no-op', () => {
  const p = tmpDb();
  try {
    const store = makeCloneStore(p);
    assert.doesNotThrow(() => store.deleteByAssignment('99', '99'));
  } finally { cleanup(p); }
});
