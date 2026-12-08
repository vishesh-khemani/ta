import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { findMainClasses, runMain, checkRunInput, compileLog } from '../server/tests/mainRunner.mjs';

function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'main-runner-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}

test('findMainClasses: finds packaged and default-package mains under src/main/java only', () => {
  const root = project({
    'pom.xml': '<project/>',
    'src/main/java/edu/hw/App.java': 'package edu.hw;\n\npublic class App {\n  public static void main(String[] args) {}\n}\n',
    'src/main/java/edu/hw/Helper.java': 'package edu.hw;\nclass Helper { void main() {} }\n',
    'src/main/java/Plain.java': 'class Plain { static void main(String... a) {} }\n',
    'src/test/java/edu/hw/AppTest.java': 'package edu.hw;\nclass AppTest { public static void main(String[] a) {} }\n',
  });
  try {
    assert.deepEqual(findMainClasses(root), [
      { path: 'src/main/java/Plain.java', className: 'Plain', projectDir: '', language: 'java' },
      { path: 'src/main/java/edu/hw/App.java', className: 'edu.hw.App', projectDir: '', language: 'java' },
    ]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('findMainClasses: reports the Maven project a nested main belongs to', () => {
  const root = project({
    'q1/pom.xml': '<project/>',
    'q1/src/main/java/Main.java': 'public class Main { public static void main(String[] args) {} }\n',
  });
  try {
    assert.deepEqual(findMainClasses(root), [
      { path: 'q1/src/main/java/Main.java', className: 'Main', projectDir: 'q1', language: 'java' },
    ]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('findMainClasses: no pom.xml means nothing to run', () => {
  const root = project({ 'src/main/java/Main.java': 'class Main { public static void main(String[] a) {} }' });
  try {
    assert.deepEqual(findMainClasses(root), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('runMain: refuses a path that is not a main class, without starting Docker', async () => {
  const root = project({
    'pom.xml': '<project/>',
    'src/main/java/Main.java': 'class Main { public static void main(String[] a) {} }',
  });
  try {
    const result = await runMain(root, { path: 'src/main/java/Other.java' });
    assert.equal(result.inputError, true);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /no main method/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('checkRunInput: validates args and stdin', () => {
  assert.equal(checkRunInput({ args: ['a', 'b'], stdin: 'x' }), null);
  assert.equal(checkRunInput({}), null);
  assert.match(checkRunInput({ args: 'a b' }), /list of strings/);
  assert.match(checkRunInput({ args: [1] }), /list of strings/);
  assert.match(checkRunInput({ args: Array(21).fill('a') }), /At most 20/);
  assert.match(checkRunInput({ args: ['x'.repeat(1001)] }), /at most 1000/);
  assert.match(checkRunInput({ stdin: 5 }), /stdin must be a string/);
  assert.match(checkRunInput({ stdin: 'x'.repeat(64 * 1024 + 1) }), /64 KB/);
});

test('compileLog: drops JVM chatter and Maven\'s generic advice', () => {
  const log = [
    'Picked up JAVA_TOOL_OPTIONS: -Djava.io.tmpdir=/tmp',
    'Failed to load native library:jansi-2.4.3-x-libjansi.so. ...',
    'java.lang.UnsatisfiedLinkError: /tmp/jansi.so: failed to map segment',
    '[ERROR] COMPILATION ERROR : ',
    '[ERROR] /sandbox/src/main/java/A.java:[1,2] cannot find symbol',
    '[ERROR] -> [Help 1]',
    '[ERROR] To see the full stack trace of the errors, re-run Maven with the -e switch.',
  ].join('\n');
  assert.equal(compileLog(log), '[ERROR] COMPILATION ERROR : \n[ERROR] /sandbox/src/main/java/A.java:[1,2] cannot find symbol');
  assert.equal(compileLog('plain failure\n'), 'plain failure');
});

test('findMainClasses: C++ files that define main, skipping tests and library code', () => {
  const root = project({
    'hw2/CMakeLists.txt': 'project(hw2)',
    'hw2/src/q1_main.cpp': '#include "q1.h"\nint main(int argc, char* argv[]) { return run(argc, argv); }\n',
    'hw2/src/q1.cpp': 'int run(int, char**) { return 0; }\n',
    'hw2/tests/q1_test.cpp': 'int main() {}\n',
    'hw2/build/stale_main.cpp': 'int main() {}\n',
    'loose_main.cpp': 'int main() {}\n',
  });
  try {
    assert.deepEqual(findMainClasses(root), [
      { path: 'hw2/src/q1_main.cpp', className: 'src/q1_main.cpp', projectDir: 'hw2', language: 'cpp' },
    ]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
