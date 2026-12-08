import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { definesMain, findCMakeRoots, parseGTestReport, runGTestTests, renamedMainScript } from '../server/tests/cppTestRunner.mjs';

function tmpDir() {
  const d = path.join(os.tmpdir(), `cpp-runner-test-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function cleanup(d) {
  fs.rmSync(d, { recursive: true, force: true });
}

// Captured verbatim from a real `gcc:13` + vendored GoogleTest v1.17.0 run
// (--gtest_output=xml:...) covering a pass, a failure with a message
// containing XML-special characters, and a compile-time DISABLED_ test.
const PASS_FAIL_DISABLED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites tests="3" failures="1" disabled="1" errors="0" time="0." timestamp="2026-07-14T02:39:36.773" name="AllTests">
  <testsuite name="SampleTest" tests="3" failures="1" disabled="1" skipped="0" errors="0" time="0." timestamp="2026-07-14T02:39:36.773">
    <testcase name="Passes" file="sample_test.cpp" line="3" status="run" result="completed" time="0." timestamp="2026-07-14T02:39:36.773" classname="SampleTest" />
    <testcase name="FailsWithComparison" file="sample_test.cpp" line="7" status="run" result="completed" time="0." timestamp="2026-07-14T02:39:36.773" classname="SampleTest">
      <failure message="sample_test.cpp:9&#x0A;Expected: (b) &lt; (a), actual: 5 vs 3&#x0A;custom message with &lt;angle&gt; brackets &amp; ampersand&#x0A;" type=""><![CDATA[sample_test.cpp:9
Expected: (b) < (a), actual: 5 vs 3
custom message with <angle> brackets & ampersand
]]></failure>
    </testcase>
    <testcase name="DISABLED_SkippedOne" file="sample_test.cpp" line="12" status="notrun" result="suppressed" time="0." timestamp="1970-01-01T00:00:00.000" classname="SampleTest" />
  </testsuite>
</testsuites>`;

// Captured from a run with a passing test and a GTEST_SKIP() runtime skip.
const RUNTIME_SKIP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites tests="2" failures="0" disabled="0" errors="0" time="0." timestamp="2026-07-14T02:39:57.864" name="AllTests">
  <testsuite name="SampleTest" tests="2" failures="0" disabled="0" skipped="1" errors="0" time="0." timestamp="2026-07-14T02:39:57.864">
    <testcase name="Passes" file="sample_test.cpp" line="3" status="run" result="completed" time="0." timestamp="2026-07-14T02:39:57.864" classname="SampleTest" />
    <testcase name="RuntimeSkipped" file="sample_test.cpp" line="7" status="run" result="skipped" time="0." timestamp="2026-07-14T02:39:57.864" classname="SampleTest">
      <skipped message="sample_test.cpp:8&#x0A;skipping at runtime&#x0A;"><![CDATA[sample_test.cpp:8
skipping at runtime
]]></skipped>
    </testcase>
  </testsuite>
</testsuites>`;

// ── findCMakeRoots ─────────────────────────────────────────────────────────────

test('findCMakeRoots: empty when no CMakeLists.txt found', () => {
  const d = tmpDir();
  try {
    assert.deepEqual(findCMakeRoots(d), []);
  } finally { cleanup(d); }
});

test('findCMakeRoots: finds a top-level CMakeLists.txt', () => {
  const d = tmpDir();
  try {
    fs.writeFileSync(path.join(d, 'CMakeLists.txt'), 'project(x)');
    assert.deepEqual(findCMakeRoots(d), [path.join(d, 'CMakeLists.txt')]);
  } finally { cleanup(d); }
});

test('findCMakeRoots: only keeps the outermost root when nested', () => {
  const d = tmpDir();
  try {
    fs.writeFileSync(path.join(d, 'CMakeLists.txt'), 'project(x)');
    fs.mkdirSync(path.join(d, 'sub'));
    fs.writeFileSync(path.join(d, 'sub', 'CMakeLists.txt'), 'project(y)');
    assert.deepEqual(findCMakeRoots(d), [path.join(d, 'CMakeLists.txt')]);
  } finally { cleanup(d); }
});

test('findCMakeRoots: finds multiple independent roots', () => {
  const d = tmpDir();
  try {
    fs.mkdirSync(path.join(d, 'problem1'));
    fs.mkdirSync(path.join(d, 'problem2'));
    fs.writeFileSync(path.join(d, 'problem1', 'CMakeLists.txt'), 'project(a)');
    fs.writeFileSync(path.join(d, 'problem2', 'CMakeLists.txt'), 'project(b)');
    const roots = findCMakeRoots(d).sort();
    assert.deepEqual(roots, [
      path.join(d, 'problem1', 'CMakeLists.txt'),
      path.join(d, 'problem2', 'CMakeLists.txt'),
    ].sort());
  } finally { cleanup(d); }
});

// ── definesMain ────────────────────────────────────────────────────────────────

test('definesMain: detects main with and without argc/argv', () => {
  assert.equal(definesMain('#include "x.h"\n\nint main() {\n  return 0;\n}\n'), true);
  assert.equal(definesMain('int main(int argc, char* argv[]) {\n  return hw::run(argc, argv);\n}\n'), true);
});

test('definesMain: ignores library code and commented-out main', () => {
  assert.equal(definesMain('namespace hw {\nint runVoltageDivider(int argc, char* argv[]) {\n  return 0;\n}\n}\n'), false);
  assert.equal(definesMain('// int main() {}\n/*\nint main() {}\n*/\nint domain(int x);\n'), false);
});

test('definesMain: a main inside a namespace or class is not the program\'s main', () => {
  const namespaced = 'namespace hw {\ndouble Rectangle::Area() const {\n  return w * h;\n}\n  \nint main() {\n  return 0;\n}\n\n}  // namespace hw\n';
  assert.equal(definesMain(namespaced), false);
  assert.equal(definesMain('struct App {\n  int main() { return 0; }\n};\n'), false);
  assert.equal(definesMain('namespace hw {\nvoid f();\n}  // namespace hw\n\nint main() {\n  hw::f();\n}\n'), true);
});

test('definesMain: braces in strings, chars and comments do not hide a global main', () => {
  const src = 'const char* s = "{";\nchar c = \'{\';\n// {\n/* { */\nint big = 1\'000\'000;\nint main() { return 0; }\n';
  assert.equal(definesMain(src), true);
  assert.equal(definesMain('const char* s = "\\"{";\nint main() {}\n'), true);
});

// ── parseGTestReport ───────────────────────────────────────────────────────────

test('parseGTestReport: parses passing, failing, and disabled cases', () => {
  const suites = parseGTestReport(PASS_FAIL_DISABLED_XML, 'hw3');
  assert.equal(suites.length, 1);
  const suite = suites[0];
  assert.equal(suite.name, 'SampleTest');
  assert.equal(suite.fqn, 'hw3/SampleTest');
  assert.equal(suite.tests, 3);
  assert.equal(suite.failures, 1);
  assert.equal(suite.errors, 0);
  assert.equal(suite.skipped, 1); // disabled(1) + skipped(0)

  const byName = Object.fromEntries(suite.cases.map(c => [c.name, c]));
  assert.equal(byName.Passes.status, 'passed');
  assert.equal(byName.FailsWithComparison.status, 'failed');
  assert.equal(byName.DISABLED_SkippedOne.status, 'skipped');
});

test('parseGTestReport: extracts unescaped failure message from CDATA, not the XML-entity-escaped attribute', () => {
  const suites = parseGTestReport(PASS_FAIL_DISABLED_XML, 'hw3');
  const failing = suites[0].cases.find(c => c.name === 'FailsWithComparison');
  assert.match(failing.message, /Expected: \(b\) < \(a\), actual: 5 vs 3/);
  assert.match(failing.message, /custom message with <angle> brackets & ampersand/);
  assert.doesNotMatch(failing.message, /&lt;|&amp;/);
});

test('parseGTestReport: a runtime GTEST_SKIP() maps to status "skipped" with its message', () => {
  const suites = parseGTestReport(RUNTIME_SKIP_XML, 'hw3');
  const suite = suites[0];
  assert.equal(suite.skipped, 1);
  const skipped = suite.cases.find(c => c.name === 'RuntimeSkipped');
  assert.equal(skipped.status, 'skipped');
  assert.match(skipped.message, /skipping at runtime/);
});

// ── runGTestTests ──────────────────────────────────────────────────────────────

test('runGTestTests: returns run_error when no CMakeLists.txt found', async () => {
  const d = tmpDir();
  try {
    const result = await runGTestTests(d);
    assert.deepEqual(result.packages, []);
    assert.match(result.run_error, /No CMakeLists\.txt found/);
  } finally { cleanup(d); }
});

test('runGTestTests: returns run_error when a CMake root has no *_test.cpp files', async () => {
  const d = tmpDir();
  try {
    fs.writeFileSync(path.join(d, 'CMakeLists.txt'), 'project(x)');
    fs.writeFileSync(path.join(d, 'main.cpp'), 'int main() { return 0; }');
    const result = await runGTestTests(d);
    assert.deepEqual(result.packages, []);
    assert.match(result.run_error, /No \*_test\.cpp/);
  } finally { cleanup(d); }
});

test('renamedMainScript: compiles each file alone with a unique renamed main', () => {
  const script = renamedMainScript(['q1.cpp', "it's_main.cpp"], { buildDir: '.b', flags: '-Iinc' });
  assert.match(script, /^objs=""; /);
  assert.match(script, /g\+\+ -std=c\+\+17 -Iinc -c -ffunction-sections -Dmain=__hw_unused_main_0 'q1\.cpp' -o \.b\/main_0\.o/);
  assert.match(script, /-Dmain=__hw_unused_main_1 'it'\\''s_main\.cpp' -o \.b\/main_1\.o/);
  assert.match(script, /then objs="\$objs \.b\/main_1\.o"/);
  assert.equal(renamedMainScript([], { buildDir: '.b' }), 'objs=""');
});
