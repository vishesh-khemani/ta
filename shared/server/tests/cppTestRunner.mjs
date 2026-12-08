import { readdirSync, readFileSync } from 'fs';
import { cp, mkdir, rm } from 'fs/promises';
import { join, dirname, relative, sep } from 'path';
import { tmpdir } from 'os';
import { randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import { dockerRun, shWithArgs } from '../dockerSandbox.mjs';

const TIMEOUT_MS = 60 * 1000;
const MEMORY = '512m';
const VENDOR_GTEST_DIR = join(fileURLToPath(new URL('.', import.meta.url)), 'vendor', 'gtest');

export async function runGTestTests(repoDir) {
  const cmakeRoots = findCMakeRoots(repoDir);
  if (cmakeRoots.length === 0) {
    return { packages: [], run_error: 'No CMakeLists.txt found' };
  }

  const allPackages = [];
  const errors = [];

  for (const cmakePath of cmakeRoots) {
    const projectDir = dirname(cmakePath);
    const result = await runOneProject(repoDir, projectDir);
    if (result.run_error) errors.push(result.run_error);
    if (result.package) allPackages.push(result.package);
  }

  if (allPackages.length === 0 && errors.length > 0) {
    return { packages: [], run_error: errors.join('\n\n---\n\n') };
  }
  return { packages: allPackages, run_error: null };
}

export function findCMakeRoots(repoDir) {
  const allCmakeLists = [];
  collectCMakeLists(repoDir, allCmakeLists);
  if (allCmakeLists.length === 0) return [];
  const cmakeDirs = new Set(allCmakeLists.map(p => dirname(p)));
  return allCmakeLists.filter(cmakePath => {
    let cur = dirname(dirname(cmakePath));
    while (cur.length >= repoDir.length) {
      if (cmakeDirs.has(cur)) return false;
      const next = dirname(cur);
      if (next === cur) break;
      cur = next;
    }
    return true;
  });
}

function collectCMakeLists(dir, results) {
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (isIgnoredDir(entry.name)) continue;
      if (entry.isDirectory()) {
        collectCMakeLists(join(dir, entry.name), results);
      } else if (entry.name === 'CMakeLists.txt') {
        results.push(join(dir, entry.name));
      }
    }
  } catch {
    // ignore unreadable dirs
  }
}

export function isIgnoredDir(name) {
  return name === '.git' || name === 'build' || name === 'node_modules' ||
    name === '.grade-build' || name === '.grade-results' || name.startsWith('cmake-build-');
}

async function runOneProject(repoDir, projectDir) {
  const projectRelPath = relative(repoDir, projectDir) || '.';
  const scratchDir = join(tmpdir(), `grade_cpp_${Date.now()}_${randomBytes(4).toString('hex')}`);
  try {
    await mkdir(scratchDir, { recursive: true });
    await cp(projectDir, scratchDir, {
      recursive: true,
      filter: src => !isIgnoredDir(src.split(sep).pop()),
    });

    const sourceFiles = findSourceFiles(scratchDir);
    const testFiles = sourceFiles.filter(isTestFile);
    if (testFiles.length === 0) {
      return { run_error: `No *_test.cpp/*_test.cc files found under ${projectRelPath}` };
    }

    // Standalone programs (e.g. q1_main.cpp) each define main(), which would
    // clash with gtest_main and with each other, so leave them out.
    const compileFiles = sourceFiles
      .filter(f => isTestFile(f) || !definesMain(readFileSync(f, 'utf8')))
      .map(f => relative(scratchDir, f));
    const buildAndRun = [
      'mkdir -p .grade-build .grade-results',
      `g++ -std=c++17 -I/opt/gtest/include ${compileFiles.map(shQuote).join(' ')} ` +
        '-L/opt/gtest/lib -lgtest -lgtest_main -lpthread -o .grade-build/tests',
      './.grade-build/tests --gtest_output=xml:.grade-results/gtest.xml',
    ].join(' && ');

    const { output } = await dockerRun(
      'gcc:13',
      scratchDir,
      shWithArgs(buildAndRun, []),
      TIMEOUT_MS,
      MEMORY,
      ['-v', `${VENDOR_GTEST_DIR}:/opt/gtest:ro`],
    );

    let xml;
    try {
      xml = readFileSync(join(scratchDir, '.grade-results', 'gtest.xml'), 'utf8');
    } catch {
      return { run_error: output || `No gtest report produced for ${projectRelPath}` };
    }

    return { package: { name: projectRelPath, suites: parseGTestReport(xml, projectRelPath) } };
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function findSourceFiles(dir) {
  const results = [];
  collectSourceFiles(dir, results);
  return results;
}

function collectSourceFiles(dir, results) {
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (isIgnoredDir(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        collectSourceFiles(full, results);
      } else if (/\.(cpp|cc)$/.test(entry.name)) {
        results.push(full);
      }
    }
  } catch {
    // ignore unreadable dirs
  }
}

export function isTestFile(path) {
  return /_test\.(cpp|cc)$/.test(path);
}

export function definesMain(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return /^\s*int\s+main\s*\(/m.test(code);
}

export function shQuote(path) {
  return `'${path.replace(/'/g, `'\\''`)}'`;
}

export function parseGTestReport(xml, projectRelPath) {
  const suites = [];
  const re = /<testsuite\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testsuite>)/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const body = m[2] ?? '';
    const name = getAttr(attrs, 'name') ?? 'Unknown';
    suites.push({
      name,
      fqn: `${projectRelPath}/${name}`,
      tests: parseInt(getAttr(attrs, 'tests') ?? '0', 10),
      failures: parseInt(getAttr(attrs, 'failures') ?? '0', 10),
      errors: 0,
      skipped: parseInt(getAttr(attrs, 'skipped') ?? '0', 10) + parseInt(getAttr(attrs, 'disabled') ?? '0', 10),
      time: parseFloat(getAttr(attrs, 'time') ?? '0') || null,
      cases: parseGTestCases(body),
    });
  }
  return suites;
}

function parseGTestCases(xml) {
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
      message = cdataText(body, 'failure');
    } else if (/<skipped\b/.test(body) || getAttr(attrs, 'result') === 'skipped') {
      status = 'skipped';
      message = cdataText(body, 'skipped');
    } else if (getAttr(attrs, 'status') === 'notrun') {
      status = 'skipped';
    }
    cases.push({ name, status, time, message, type });
  }
  return cases;
}

// GoogleTest's XML puts the raw (unescaped) failure/skip text inside a CDATA
// section as well as an entity-escaped copy in the `message` attribute — read
// from CDATA so we don't need to hand-roll XML entity decoding.
function cdataText(body, tag) {
  const m = body.match(new RegExp(`<${tag}\\b[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>`));
  return m ? m[1].trim() : null;
}

function getAttr(attrs, name) {
  const m = attrs.match(new RegExp(`${name}="([^"]*)"`));
  return m ? m[1] : null;
}
