import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { runMavenTests, parseSurefireReports } from '../server/tests/testRunner.mjs';

function tmpDir() {
  const d = path.join(os.tmpdir(), `runner-test-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function cleanup(d) {
  fs.rmSync(d, { recursive: true, force: true });
}

function writeSurefireXml(dir, filename, xml) {
  const reportsDir = path.join(dir, 'target', 'surefire-reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  fs.writeFileSync(path.join(reportsDir, filename), xml, 'utf8');
}

const PASSING_XML = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuite name="com.example.FooTest" tests="2" failures="0" errors="0" skipped="0" time="0.456">
  <testcase name="testPasses" time="0.200" />
  <testcase name="testAlsoPasses" time="0.256" />
</testsuite>`;

const FAILING_XML = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuite name="com.example.BarTest" tests="3" failures="1" errors="1" skipped="1" time="0.300">
  <testcase name="testOk" time="0.100" />
  <testcase name="testFails" time="0.100">
    <failure message="expected 1 but was 2" type="org.junit.AssertionError">stack trace</failure>
  </testcase>
  <testcase name="testErrors" time="0.050">
    <error message="NullPointerException" type="java.lang.NullPointerException">stack</error>
  </testcase>
  <testcase name="testSkipped" time="0.000">
    <skipped />
  </testcase>
</testsuite>`;

const MULTI_PACKAGE_XML_A = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuite name="com.example.alpha.AlphaTest" tests="1" failures="0" errors="0" skipped="0" time="0.1">
  <testcase name="testA" time="0.1" />
</testsuite>`;

const MULTI_PACKAGE_XML_B = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuite name="com.example.beta.BetaTest" tests="1" failures="0" errors="0" skipped="0" time="0.2">
  <testcase name="testB" time="0.2" />
</testsuite>`;

// ── runMavenTests ──────────────────────────────────────────────────────────────

test('runMavenTests: returns run_error when no pom.xml found', async () => {
  const d = tmpDir();
  try {
    const result = await runMavenTests(d);
    assert.deepEqual(result.packages, []);
    assert.match(result.run_error, /No pom\.xml found/);
  } finally { cleanup(d); }
});

// ── parseSurefireReports ───────────────────────────────────────────────────────

test('parseSurefireReports: returns run_error when no surefire-reports dir exists', () => {
  const d = tmpDir();
  try {
    const result = parseSurefireReports(d, 'build failed');
    assert.deepEqual(result.packages, []);
    assert.equal(result.run_error, 'build failed');
  } finally { cleanup(d); }
});

test('parseSurefireReports: returns generic error when no reports and no stderr', () => {
  const d = tmpDir();
  try {
    const result = parseSurefireReports(d, null);
    assert.deepEqual(result.packages, []);
    assert.match(result.run_error, /No surefire reports found/);
  } finally { cleanup(d); }
});

test('parseSurefireReports: parses passing test suite', () => {
  const d = tmpDir();
  try {
    writeSurefireXml(d, 'TEST-com.example.FooTest.xml', PASSING_XML);
    const result = parseSurefireReports(d);
    assert.equal(result.run_error, null);
    assert.equal(result.packages.length, 1);
    const pkg = result.packages[0];
    assert.equal(pkg.name, 'com.example');
    assert.equal(pkg.suites.length, 1);
    const suite = pkg.suites[0];
    assert.equal(suite.name, 'FooTest');
    assert.equal(suite.fqn, 'com.example.FooTest');
    assert.equal(suite.tests, 2);
    assert.equal(suite.failures, 0);
    assert.equal(suite.errors, 0);
    assert.equal(suite.skipped, 0);
    assert.equal(suite.cases.length, 2);
    assert.equal(suite.cases[0].name, 'testPasses');
    assert.equal(suite.cases[0].status, 'passed');
  } finally { cleanup(d); }
});

test('parseSurefireReports: parses failures, errors, and skips correctly', () => {
  const d = tmpDir();
  try {
    writeSurefireXml(d, 'TEST-com.example.BarTest.xml', FAILING_XML);
    const result = parseSurefireReports(d);
    assert.equal(result.run_error, null);
    const suite = result.packages[0].suites[0];
    assert.equal(suite.tests, 3);
    assert.equal(suite.failures, 1);
    assert.equal(suite.errors, 1);
    assert.equal(suite.skipped, 1);
    const byName = Object.fromEntries(suite.cases.map(c => [c.name, c]));
    assert.equal(byName.testOk.status, 'passed');
    assert.equal(byName.testFails.status, 'failed');
    assert.equal(byName.testFails.message, 'expected 1 but was 2');
    assert.equal(byName.testFails.type, 'org.junit.AssertionError');
    assert.equal(byName.testErrors.status, 'error');
    assert.equal(byName.testErrors.type, 'java.lang.NullPointerException');
    assert.equal(byName.testSkipped.status, 'skipped');
  } finally { cleanup(d); }
});

test('parseSurefireReports: groups suites by package', () => {
  const d = tmpDir();
  try {
    writeSurefireXml(d, 'TEST-com.example.alpha.AlphaTest.xml', MULTI_PACKAGE_XML_A);
    writeSurefireXml(d, 'TEST-com.example.beta.BetaTest.xml',   MULTI_PACKAGE_XML_B);
    const result = parseSurefireReports(d);
    assert.equal(result.packages.length, 2);
    const names = result.packages.map(p => p.name).sort();
    assert.deepEqual(names, ['com.example.alpha', 'com.example.beta']);
  } finally { cleanup(d); }
});

test('parseSurefireReports: packages are sorted alphabetically', () => {
  const d = tmpDir();
  try {
    writeSurefireXml(d, 'TEST-z.pkg.Z.xml', `<testsuite name="z.pkg.Z" tests="0" failures="0" errors="0" skipped="0" time="0" />`);
    writeSurefireXml(d, 'TEST-a.pkg.A.xml', `<testsuite name="a.pkg.A" tests="0" failures="0" errors="0" skipped="0" time="0" />`);
    const result = parseSurefireReports(d);
    assert.equal(result.packages[0].name, 'a.pkg');
    assert.equal(result.packages[1].name, 'z.pkg');
  } finally { cleanup(d); }
});

test('parseSurefireReports: finds surefire-reports nested in subdirectory', () => {
  const d = tmpDir();
  try {
    const nestedDir = path.join(d, 'module', 'target', 'surefire-reports');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(path.join(nestedDir, 'TEST-pkg.MyTest.xml'), PASSING_XML, 'utf8');
    const result = parseSurefireReports(d);
    assert.equal(result.run_error, null);
    assert.equal(result.packages.length, 1);
  } finally { cleanup(d); }
});

test('parseSurefireReports: handles test class with no package (default package)', () => {
  const d = tmpDir();
  try {
    writeSurefireXml(d, 'TEST-MyTest.xml', `<testsuite name="MyTest" tests="1" failures="0" errors="0" skipped="0" time="0.1">
      <testcase name="testSomething" time="0.1" />
    </testsuite>`);
    const result = parseSurefireReports(d);
    assert.equal(result.run_error, null);
    const suite = result.packages[0].suites[0];
    assert.equal(suite.fqn, 'MyTest');
    assert.equal(suite.name, 'MyTest');
  } finally { cleanup(d); }
});

test('parseSurefireReports: decodes XML entities in failure messages', () => {
  const d = tmpDir();
  try {
    writeSurefireXml(d, 'TEST-hw.Q1Test.xml', `<testsuite name="hw.Q1Test" tests="1" failures="1" errors="0" skipped="0">
  <testcase name="adds"><failure message="expected: &lt;3&gt; but was: &lt;0&gt; &amp; &quot;x&quot; &#65;" type="T"/></testcase>
</testsuite>`);
    const [c] = parseSurefireReports(d).packages[0].suites[0].cases;
    assert.equal(c.message, 'expected: <3> but was: <0> & "x" A');
  } finally { cleanup(d); }
});

test('parseSurefireReports: truncates very long failure messages', () => {
  const d = tmpDir();
  try {
    writeSurefireXml(d, 'TEST-hw.Q1Test.xml', `<testsuite name="hw.Q1Test" tests="1" failures="1" errors="0" skipped="0">
  <testcase name="adds"><failure message="${'x'.repeat(10000)}" type="T"/></testcase>
</testsuite>`);
    const [c] = parseSurefireReports(d).packages[0].suites[0].cases;
    assert.ok(c.message.length < 4200);
    assert.match(c.message, /truncated/);
  } finally { cleanup(d); }
});
