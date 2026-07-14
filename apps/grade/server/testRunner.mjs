import { readdirSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { findCMakeRoots, runGTestTests } from './cppTestRunner.mjs';

const execFileAsync = promisify(execFile);
const TIMEOUT_MS = 5 * 60 * 1000;

export async function runTests(repoDir) {
  if (findPomRoots(repoDir).length > 0) return runMavenTests(repoDir);
  if (findCMakeRoots(repoDir).length > 0) return runGTestTests(repoDir);
  return { packages: [], run_error: 'No pom.xml or CMakeLists.txt found — cannot determine project language' };
}

export async function runMavenTests(repoDir) {
  const pomRoots = findPomRoots(repoDir);
  if (pomRoots.length === 0) {
    return { packages: [], run_error: 'No pom.xml found' };
  }

  const allPackages = [];
  const errors = [];

  for (const pomPath of pomRoots) {
    const projectDir = dirname(pomPath);
    let mvnStderr = null;
    try {
      await execFileAsync('mvn', ['test', '--batch-mode'], {
        cwd: projectDir,
        timeout: TIMEOUT_MS,
      });
    } catch (err) {
      mvnStderr = err.stderr?.trim() || null;
    }
    const result = parseSurefireReports(projectDir, mvnStderr);
    if (result.run_error) errors.push(result.run_error);
    allPackages.push(...result.packages);
  }

  if (allPackages.length === 0 && errors.length > 0) {
    return { packages: [], run_error: errors.join('\n\n---\n\n') };
  }
  return { packages: allPackages, run_error: null };
}

export function findPomRoots(repoDir) {
  const allPoms = [];
  collectPoms(repoDir, allPoms);
  if (allPoms.length === 0) return [];
  const pomDirs = new Set(allPoms.map(p => dirname(p)));
  return allPoms.filter(pomPath => {
    let cur = dirname(dirname(pomPath));
    while (cur.length >= repoDir.length) {
      if (pomDirs.has(cur)) return false;
      const next = dirname(cur);
      if (next === cur) break;
      cur = next;
    }
    return true;
  });
}

function collectPoms(dir, results) {
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'target' || entry.name === 'node_modules') continue;
      if (entry.isDirectory()) {
        collectPoms(join(dir, entry.name), results);
      } else if (entry.name === 'pom.xml') {
        results.push(join(dir, entry.name));
      }
    }
  } catch {
    // ignore unreadable dirs
  }
}

export function parseSurefireReports(repoDir, mvnStderr = null) {
  const reportDirs = findReportDirs(repoDir);
  if (reportDirs.length === 0) {
    return { packages: [], run_error: mvnStderr ?? 'No surefire reports found' };
  }

  const suites = [];

  for (const dir of reportDirs) {
    const xmlFiles = readdirSync(dir).filter(f => f.startsWith('TEST-') && f.endsWith('.xml'));
    for (const xmlFile of xmlFiles) {
      const content = readFileSync(join(dir, xmlFile), 'utf8');
      const attrs = parseSuiteAttrs(content);
      if (!attrs) continue;
      suites.push({
        name: shortName(attrs.fqn),
        fqn: attrs.fqn,
        tests: attrs.tests,
        failures: attrs.failures,
        errors: attrs.errors,
        skipped: attrs.skipped,
        time: attrs.time,
        cases: parseTestCases(content),
      });
    }
  }

  return { packages: groupByPackage(suites), run_error: null };
}

function parseSuiteAttrs(xml) {
  const m = xml.match(/<testsuite\s([^>]*)/);
  if (!m) return null;
  const attrs = m[1];
  return {
    fqn: getAttr(attrs, 'name') ?? 'Unknown',
    tests: parseInt(getAttr(attrs, 'tests') ?? '0', 10),
    failures: parseInt(getAttr(attrs, 'failures') ?? '0', 10),
    errors: parseInt(getAttr(attrs, 'errors') ?? '0', 10),
    skipped: parseInt(getAttr(attrs, 'skipped') ?? '0', 10),
    time: parseFloat(getAttr(attrs, 'time') ?? '0') || null,
  };
}

function parseTestCases(xml) {
  const cases = [];
  const re = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const body = m[2] ?? '';
    const name = getAttr(attrs, 'name') ?? 'unknown';
    const time = parseFloat(getAttr(attrs, 'time') ?? '0') || null;
    let status = 'passed', message = null, type = null;
    if (/<failure\b/.test(body)) {
      status = 'failed';
      const fm = body.match(/<failure\b([^>]*)/);
      if (fm) { message = getAttr(fm[1], 'message'); type = getAttr(fm[1], 'type'); }
    } else if (/<error\b/.test(body)) {
      status = 'error';
      const em = body.match(/<error\b([^>]*)/);
      if (em) { message = getAttr(em[1], 'message'); type = getAttr(em[1], 'type'); }
    } else if (/<skipped/.test(body)) {
      status = 'skipped';
    }
    cases.push({ name, status, time, message, type });
  }
  return cases;
}

function groupByPackage(suites) {
  const pkgMap = new Map();
  for (const suite of suites) {
    const pkg = packageOf(suite.fqn);
    if (!pkgMap.has(pkg)) pkgMap.set(pkg, []);
    pkgMap.get(pkg).push(suite);
  }
  return [...pkgMap.entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name, suites]) => ({ name, suites }));
}

function findReportDirs(dir) {
  const results = [];
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === '.git') continue;
      const child = join(dir, entry.name);
      if (entry.name === 'surefire-reports') {
        results.push(child);
      } else {
        results.push(...findReportDirs(child));
      }
    }
  } catch {
    // ignore unreadable dirs
  }
  return results;
}

function getAttr(attrs, name) {
  const m = attrs.match(new RegExp(`${name}="([^"]*)"`));
  return m ? m[1] : null;
}

function packageOf(fqn) {
  const i = fqn.lastIndexOf('.');
  return i >= 0 ? fqn.slice(0, i) : '';
}

function shortName(fqn) {
  const i = fqn.lastIndexOf('.');
  return i >= 0 ? fqn.slice(i + 1) : fqn;
}
