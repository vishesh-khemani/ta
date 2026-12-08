import { readdirSync, readFileSync, existsSync } from 'fs';
import { cp, mkdir, rm } from 'fs/promises';
import { join, dirname, sep } from 'path';
import { homedir, tmpdir } from 'os';
import { randomBytes } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { findCMakeRoots, runGTestTests } from './cppTestRunner.mjs';
import { dockerRun } from '../dockerSandbox.mjs';

const execFileAsync = promisify(execFile);
const TIMEOUT_MS = 5 * 60 * 1000;
export const MAVEN_IMAGE = 'maven:3.9-eclipse-temurin-21';
const MESSAGE_LIMIT = 4096;

// Read-only dependency cache mounted into the sandbox, which has no network.
// It only ever holds what warmMavenCache() resolved for trusted template repos.
export function defaultM2Dir() {
  return process.env.M2_CACHE_DIR || join(homedir(), '.m2', 'repository');
}

export async function runTests(repoDir, opts = {}) {
  if (findPomRoots(repoDir).length > 0) return runMavenTests(repoDir, opts);
  if (findCMakeRoots(repoDir).length > 0) return runGTestTests(repoDir);
  return { packages: [], run_error: 'No pom.xml or CMakeLists.txt found — cannot determine project language' };
}

export async function runMavenTests(repoDir, { m2Dir = defaultM2Dir() } = {}) {
  const pomRoots = findPomRoots(repoDir);
  if (pomRoots.length === 0) {
    return { packages: [], run_error: 'No pom.xml found' };
  }

  const allPackages = [];
  const errors = [];

  for (const pomPath of pomRoots) {
    const result = await runOneMavenProject(dirname(pomPath), m2Dir);
    if (result.run_error) errors.push(result.run_error);
    allPackages.push(...result.packages);
  }

  if (allPackages.length === 0 && errors.length > 0) {
    return { packages: [], run_error: errors.join('\n\n---\n\n') };
  }
  return { packages: allPackages, run_error: null };
}

// Student code (tests, and any plugin a pom.xml adds) runs only inside a
// no-network container against a scratch copy of the project.
async function runOneMavenProject(projectDir, m2Dir) {
  const scratchDir = join(tmpdir(), `grade_mvn_${Date.now()}_${randomBytes(4).toString('hex')}`);
  try {
    await mkdir(scratchDir, { recursive: true });
    await cp(projectDir, scratchDir, {
      recursive: true,
      filter: src => !isIgnoredMavenEntry(src.split(sep).pop()),
    });

    const { output } = await dockerRun(
      MAVEN_IMAGE,
      scratchDir,
      ['-o', '-B', '-q', '-Dmaven.repo.local=/m2', '-Dsurefire.timeout=120', 'test'],
      TIMEOUT_MS,
      '1g',
      mavenDockerFlags(m2Dir),
    );

    return parseSurefireReports(scratchDir, explainMavenOutput(output));
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}

// .mvn/ (maven.config, jvm.config, extensions.xml) and the wrapper would let
// a repo inject flags or swap the Maven binary, so they never reach the sandbox.
export function isIgnoredMavenEntry(name) {
  return name === '.git' || name === 'target' || name === 'node_modules' ||
    name === '.mvn' || name === 'mvnw' || name === 'mvnw.cmd';
}

export function mavenDockerFlags(m2Dir) {
  const flags = [
    '--entrypoint', 'mvn',
    '--cpus', '1',
    '--pids-limit', '512',
    '-v', `${m2Dir}:/m2:ro`,
    '-e', 'HOME=/tmp',
    '-e', 'MAVEN_CONFIG=/tmp/.m2',
    '-e', 'MAVEN_OPTS=-Xmx384m',
    '-e', 'JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=/tmp',
  ];
  if (typeof process.getuid === 'function') {
    flags.push('--user', `${process.getuid()}:${process.getgid()}`);
  }
  return flags;
}

export function explainMavenOutput(output) {
  if (!output || output === '(no output)') return null;
  if (/offline mode|has not been downloaded from it before|could not be resolved/i.test(output)) {
    return 'Only the template\'s dependencies are available — a dependency or plugin added to pom.xml could not be resolved.\n\n' + output;
  }
  return output;
}

// Resolves everything a template's build and test run needs into m2Dir, with
// network, on the host. Only ever call this on trusted (template) repos.
// A real `mvn test` is used rather than dependency:go-offline, which misses
// the surefire providers resolved at test time.
export async function warmMavenCache(templateDir, m2Dir = defaultM2Dir()) {
  for (const pomPath of findPomRoots(templateDir)) {
    try {
      await execFileAsync('mvn', ['-B', '-q', `-Dmaven.repo.local=${m2Dir}`, '-Dmaven.test.failure.ignore=true', 'test'], {
        cwd: dirname(pomPath),
        timeout: TIMEOUT_MS,
      });
    } catch (err) {
      // Skeleton code may not compile yet; whatever resolved is still cached.
      console.error(`warmMavenCache: ${pomPath}: ${err.message.split('\n')[0]}`);
    }
  }
}

export function m2CacheExists(m2Dir = defaultM2Dir()) {
  return existsSync(m2Dir);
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
    cases.push({ name, status, time, message: truncate(message), type });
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

function truncate(text) {
  if (text == null || text.length <= MESSAGE_LIMIT) return text;
  return text.slice(0, MESSAGE_LIMIT) + '… (truncated)';
}

// Attribute values arrive XML-escaped ("expected: &lt;3&gt;"); callers want
// plain text and escape it themselves for display.
function getAttr(attrs, name) {
  const m = attrs.match(new RegExp(`${name}="([^"]*)"`));
  return m ? decodeXmlEntities(m[1]) : null;
}

function decodeXmlEntities(text) {
  return text.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (entity, name) => {
    const lower = name.toLowerCase();
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'amp') return '&';
    const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

function packageOf(fqn) {
  const i = fqn.lastIndexOf('.');
  return i >= 0 ? fqn.slice(0, i) : '';
}

function shortName(fqn) {
  const i = fqn.lastIndexOf('.');
  return i >= 0 ? fqn.slice(i + 1) : fqn;
}
