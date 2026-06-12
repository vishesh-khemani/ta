import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { makeCloneStore } from '../server/store/cloneStore.mjs';
import { makeTestStore } from '../server/store/testStore.mjs';

function tmpDb() {
  return path.join(os.tmpdir(), `test-store-${Math.random().toString(36).slice(2)}.db`);
}

function cleanup(p) {
  try { fs.unlinkSync(p); } catch { /* ignore */ }
}

function makeStores(p) {
  const cloneStore = makeCloneStore(p);
  const testStore = makeTestStore(p);
  return { cloneStore, testStore };
}

const passingSuite = {
  run_error: null,
  packages: [{
    name: 'com.example',
    suites: [{
      name: 'FooTest',
      fqn: 'com.example.FooTest',
      tests: 2, failures: 0, errors: 0, skipped: 0, time: 0.5,
      cases: [
        { name: 'testA', status: 'passed', time: 0.2, message: null, type: null },
        { name: 'testB', status: 'passed', time: 0.3, message: null, type: null },
      ],
    }],
  }],
};

// getResult

test('testStore: getResult returns null for unknown repo', () => {
  const p = tmpDb();
  try {
    const { testStore } = makeStores(p);
    assert.equal(testStore.getResult('1', '1', 'hw1-alice'), null);
  } finally { cleanup(p); }
});

// listResults

test('testStore: listResults returns [] when no results', () => {
  const p = tmpDb();
  try {
    const { testStore } = makeStores(p);
    assert.deepEqual(testStore.listResults('1', '1'), []);
  } finally { cleanup(p); }
});

// recordResult / getResult round-trip

test('testStore: recordResult and getResult round-trips passing result', () => {
  const p = tmpDb();
  try {
    const { cloneStore, testStore } = makeStores(p);
    cloneStore.recordCloned('1', '1', ['hw1-alice']);
    testStore.recordResult('1', '1', 'hw1-alice', passingSuite);
    const r = testStore.getResult('1', '1', 'hw1-alice');
    assert.equal(r.repo, 'hw1-alice');
    assert.equal(r.run_error, null);
    assert.equal(r.packages.length, 1);
    assert.equal(r.packages[0].suites[0].name, 'FooTest');
    assert.equal(r.packages[0].suites[0].cases.length, 2);
    assert.ok(r.ran_at);
  } finally { cleanup(p); }
});

test('testStore: recordResult stores run_error when maven fails', () => {
  const p = tmpDb();
  try {
    const { cloneStore, testStore } = makeStores(p);
    cloneStore.recordCloned('1', '1', ['hw1-alice']);
    testStore.recordResult('1', '1', 'hw1-alice', { run_error: 'No pom.xml found', packages: [] });
    const r = testStore.getResult('1', '1', 'hw1-alice');
    assert.equal(r.run_error, 'No pom.xml found');
    assert.deepEqual(r.packages, []);
  } finally { cleanup(p); }
});

test('testStore: recordResult called twice replaces previous result', () => {
  const p = tmpDb();
  try {
    const { cloneStore, testStore } = makeStores(p);
    cloneStore.recordCloned('1', '1', ['hw1-alice']);
    testStore.recordResult('1', '1', 'hw1-alice', { run_error: 'first error', packages: [] });
    testStore.recordResult('1', '1', 'hw1-alice', passingSuite);
    const r = testStore.getResult('1', '1', 'hw1-alice');
    assert.equal(r.run_error, null);
    assert.equal(r.packages.length, 1);
  } finally { cleanup(p); }
});

// listResults

test('testStore: listResults returns all repos for assignment sorted by name', () => {
  const p = tmpDb();
  try {
    const { cloneStore, testStore } = makeStores(p);
    cloneStore.recordCloned('1', '1', ['hw1-zara', 'hw1-alice', 'hw1-mike']);
    testStore.recordResult('1', '1', 'hw1-zara', passingSuite);
    testStore.recordResult('1', '1', 'hw1-alice', passingSuite);
    testStore.recordResult('1', '1', 'hw1-mike', passingSuite);
    assert.deepEqual(
      testStore.listResults('1', '1').map(r => r.repo),
      ['hw1-alice', 'hw1-mike', 'hw1-zara'],
    );
  } finally { cleanup(p); }
});

test('testStore: listResults is scoped to courseId/assignmentId', () => {
  const p = tmpDb();
  try {
    const { cloneStore, testStore } = makeStores(p);
    cloneStore.recordCloned('1', '1', ['hw1-alice']);
    cloneStore.recordCloned('1', '2', ['hw2-bob']);
    testStore.recordResult('1', '1', 'hw1-alice', passingSuite);
    testStore.recordResult('1', '2', 'hw2-bob', passingSuite);
    assert.deepEqual(testStore.listResults('1', '1').map(r => r.repo), ['hw1-alice']);
    assert.deepEqual(testStore.listResults('1', '2').map(r => r.repo), ['hw2-bob']);
  } finally { cleanup(p); }
});

// cascade delete

test('testStore: test run deleted when cloned_repo is deleted (ON DELETE CASCADE)', () => {
  const p = tmpDb();
  try {
    const { cloneStore, testStore } = makeStores(p);
    cloneStore.recordCloned('1', '1', ['hw1-alice']);
    testStore.recordResult('1', '1', 'hw1-alice', passingSuite);
    cloneStore.deleteCloned('1', '1', 'hw1-alice');
    assert.equal(testStore.getResult('1', '1', 'hw1-alice'), null);
  } finally { cleanup(p); }
});

test('testStore: all test runs deleted when assignment clones are cleared', () => {
  const p = tmpDb();
  try {
    const { cloneStore, testStore } = makeStores(p);
    cloneStore.recordCloned('1', '1', ['hw1-alice', 'hw1-bob']);
    testStore.recordResult('1', '1', 'hw1-alice', passingSuite);
    testStore.recordResult('1', '1', 'hw1-bob', passingSuite);
    cloneStore.deleteByAssignment('1', '1');
    assert.deepEqual(testStore.listResults('1', '1'), []);
  } finally { cleanup(p); }
});
