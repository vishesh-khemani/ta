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

    // Files with a global main() (standalone programs like q5_main.cpp, or a
    // graded file a student added a main to) would clash with gtest_main, so
    // their main is renamed; see renamedMainScript.
    const withMain = new Set(sourceFiles.filter(f => !isTestFile(f) && definesMain(readFileSync(f, 'utf8'))));
    const compileFiles = sourceFiles.filter(f => !withMain.has(f)).map(f => relative(scratchDir, f));
    const buildAndRun = [
      'mkdir -p .grade-build .grade-results',
      renamedMainScript([...withMain].map(f => relative(scratchDir, f)), { buildDir: '.grade-build', flags: '-I/opt/gtest/include' }),
      `g++ -std=c++17 -I/opt/gtest/include ${compileFiles.map(shQuote).join(' ')} $objs ` +
        '-L/opt/gtest/lib -lgtest -lgtest_main -lpthread -Wl,--gc-sections -o .grade-build/tests ' +
        `|| { ${catSkipped('.grade-build')}; exit 1; }`,
      './.grade-build/tests --gtest_output=xml:.grade-results/gtest.xml',
    ].join('; ');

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

// True when the file defines the program's global `main`. A `main` inside a
// namespace, class or function (e.g. hw::main) is just another function: the
// linker still needs a global one, and the file is still library code.
export function definesMain(source) {
  const code = blankCommentsAndLiterals(source);
  const re = /^[ \t]*int\s+main\s*\(/gm;
  let m;
  while ((m = re.exec(code)) !== null) {
    if (braceDepth(code, m.index) === 0) return true;
  }
  return false;
}

function braceDepth(code, end) {
  let depth = 0;
  for (let i = 0; i < end; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') depth = Math.max(0, depth - 1);
  }
  return depth;
}

// Replaces comments and string/char literals with spaces (newlines kept), so
// braces and `main` inside them don't count. A ' after a digit is a C++14
// digit separator (1'000), not a char literal.
function blankCommentsAndLiterals(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      const end = src.indexOf('\n', i);
      const stop = end < 0 ? src.length : end;
      out += ' '.repeat(stop - i);
      i = stop - 1;
    } else if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop - 1;
    } else if (c === '"' || (c === "'" && !/[0-9A-Fa-f]/.test(src[i - 1] ?? ''))) {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const stop = src[j] === c ? j + 1 : j;
      out += ' '.repeat(stop - i);
      i = stop - 1;
    } else {
      out += c;
    }
  }
  return out;
}

// Shell steps that compile each of `files` (relative to the build's working
// directory) on its own with its global main renamed to a unique unused
// function, appending each object to $objs. Linking with -Wl,--gc-sections
// then drops those renamed mains, and whatever only they referenced, so a
// program calling unwritten code doesn't break the link, while the rest of
// the file (e.g. a graded class) is still linked in. A file that doesn't
// compile is left out, with its errors saved to show if the link fails.
export function renamedMainScript(files, { buildDir, flags = '' }) {
  const steps = ['objs=""'];
  files.forEach((file, i) => {
    const obj = `${buildDir}/main_${i}.o`;
    const log = `${buildDir}/main_${i}.log`;
    steps.push(
      `if g++ -std=c++17 ${flags} -c -ffunction-sections -Dmain=__hw_unused_main_${i} ${shQuote(file)} -o ${obj} 2>${log}; ` +
      `then objs="$objs ${obj}"; ` +
      `else { echo ${shQuote(`(${file} was left out of the build because it doesn't compile:)`)}; sed 's/__hw_unused_main_[0-9]*/main/g' ${log}; } >> ${buildDir}/skipped.log; fi`);
  });
  return steps.join('; ');
}

// Prints renamedMainScript's notes on files left out, if any, to stderr.
export function catSkipped(buildDir) {
  return `if [ -f ${buildDir}/skipped.log ]; then cat ${buildDir}/skipped.log >&2; fi`;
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
