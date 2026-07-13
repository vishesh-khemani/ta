import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOYSCRIPT_JAR = join(fileURLToPath(new URL('.', import.meta.url)), 'toyscript.jar');
const MIPS_JAR = join(fileURLToPath(new URL('.', import.meta.url)), 'mips.jar');

execFile('docker', ['version'], { timeout: 5000 }, err => {
  if (err) console.error('Docker unavailable — execution will fail:', err.message);
});

const BASE_FLAGS = [
  '--rm',
  '-i',
  '--network', 'none',
  '--cpus', '0.5',
  '--pids-limit', '64',
  '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--read-only',
  '--tmpfs', '/tmp:rw,nosuid,size=256m',
];

function dockerRun(image, tmpDir, cmd, timeout, memory = '256m', extraFlags = [], stdin = '') {
  return new Promise(resolve => {
    const args = [
      'run',
      ...BASE_FLAGS,
      ...extraFlags,
      '--memory', memory,
      '-v', `${tmpDir}:/sandbox:rw`,
      '-w', '/sandbox',
      image,
      ...cmd,
    ];
    const child = execFile('docker', args, { timeout, maxBuffer: 100 * 1024 },
      (err, stdout, stderr) => resolve(finish(err, stdout, stderr)));
    // The program may exit without reading stdin (e.g. no Scanner calls),
    // which closes the pipe early and would otherwise raise an EPIPE error.
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
}

function finish(err, stdout, stderr) {
  const output = ((stdout || '') + (stderr || '')).trim() || '(no output)';
  const exitCode = err ? (err.killed ? 124 : (err.code || 1)) : 0;
  return { output, exitCode };
}

// Java 21+ "unnamed class" style: `void main()` / `static void main(String[] args)`
// with no public/static modifiers. Matched only when hasMain (below) is false, since
// "public static void main(...)" also contains "static void main(...)" as a substring.
const bareMainRe = /\b(?:static\s+)?void\s+main\s*\(\s*(?:String\s*(?:\[\s*\]|\.\.\.)\s*\w*\s*)?\)/;

function wrapJavaIfNeeded(code) {
  const classMatch = code.match(/(?:public\s+|private\s+|protected\s+|abstract\s+|final\s+)*(?:class|record|interface|enum)\s+(\w+)/);
  const hasMain = /\bpublic\s+static\s+(?:final\s+)?void\s+main\s*\(|static\s+public\s+(?:final\s+)?void\s+main\s*\(/.test(code);

  if (classMatch) {
    if (!hasMain && bareMainRe.test(code)) {
      return {
        code: code.replace(bareMainRe, 'public static void main(String[] args)'),
        className: classMatch[1],
      };
    }
    return { code, className: classMatch[1] };
  }

  const lines = code.split('\n');
  let splitIdx = 0;
  while (splitIdx < lines.length) {
    const t = lines[splitIdx].trim();
    if (t === '' || t.startsWith('//') || t.startsWith('package ') || t.startsWith('import ')) splitIdx++;
    else break;
  }
  const preamble = lines.slice(0, splitIdx);
  const body = lines.slice(splitIdx);

  if (hasMain) {
    return {
      code: [...preamble, 'public class Main {', ...body.map(l => '    ' + l), '}'].join('\n'),
      className: 'Main',
    };
  }

  if (bareMainRe.test(code)) {
    const bodyText = body.join('\n').replace(bareMainRe, 'public static void main(String[] args)');
    return {
      code: [...preamble, 'public class Main {', ...bodyText.split('\n').map(l => '    ' + l), '}'].join('\n'),
      className: 'Main',
    };
  }

  return {
    code: [
      ...preamble,
      'public class Main {',
      '    public static void main(String[] args) throws Exception {',
      ...body.map(l => '        ' + l),
      '    }',
      '}',
    ].join('\n'),
    className: 'Main',
  };
}

function wrapCppIfNeeded(code) {
  if (/\bint\s+main\s*\(/.test(code)) return code;

  const lines = code.split('\n');
  let splitIdx = 0;
  while (splitIdx < lines.length) {
    const t = lines[splitIdx].trim();
    if (t === '' || t.startsWith('//') || t.startsWith('#include') || t.startsWith('#define') || t.startsWith('#pragma') || t.startsWith('using ')) splitIdx++;
    else break;
  }
  const preamble = lines.slice(0, splitIdx);
  const body = lines.slice(splitIdx);

  return [
    ...preamble,
    'int main() {',
    ...body.map(l => '    ' + l),
    '    return 0;',
    '}',
  ].join('\n');
}

// For `sh -c '<script> "$@"'` invocations, args must ride in as execFile array
// elements (not string-interpolated into the script) to avoid shell injection.
// The '_' placeholder fills $0 so the real args start at $1, matching "$@".
function shWithArgs(script, args) {
  return ['sh', '-c', script, '_', ...args];
}

export const RUNNERS = {
  javascript: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.js'),
    content: code,
    image: 'node:20-alpine',
    cmd: ['node', '--max-old-space-size=256', 'code.js', ...args],
    timeout: 10000,
  }),
  js: (...a) => RUNNERS.javascript(...a),
  python: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.py'),
    content: code,
    image: 'python:3.12-alpine',
    cmd: ['python3', 'code.py', ...args],
    timeout: 10000,
  }),
  scheme: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.scm'),
    content: code,
    image: 'schemers/guile',
    cmd: ['guile', '--no-auto-compile', 'code.scm', ...args],
    timeout: 10000,
    extraFlags: ['--platform', 'linux/amd64'],
  }),
  toyscript: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.toy'),
    content: code,
    image: 'eclipse-temurin:25-jre-alpine',
    cmd: ['java', '-Xmx256m', '-jar', '/app/toyscript.jar', 'code.toy', ...args],
    timeout: 10000,
    extraFlags: ['-v', `${TOYSCRIPT_JAR}:/app/toyscript.jar:ro`],
  }),
  cpp: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.cpp'),
    content: wrapCppIfNeeded(code),
    image: 'gcc:13',
    cmd: shWithArgs('g++ -o a.out code.cpp && ./a.out "$@"', args),
    timeout: 20000,
    memory: '512m',
  }),
  typescript: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.ts'),
    content: code,
    image: 'node:22-alpine',
    cmd: ['node', '--experimental-strip-types', '--max-old-space-size=256', 'code.ts', ...args],
    timeout: 10000,
  }),
  swift: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.swift'),
    content: code,
    image: 'swift:6.1',
    cmd: shWithArgs('swiftc -o a.out code.swift && ./a.out "$@"', args),
    timeout: 30000,
    memory: '512m',
    extraFlags: ['--tmpfs', '/root/.cache:rw,nosuid,size=256m'],
  }),
  java: (code, tmpDir, args = []) => {
    const { code: wrapped, className } = wrapJavaIfNeeded(code);
    return {
      file: join(tmpDir, `${className}.java`),
      content: wrapped,
      image: 'eclipse-temurin:21-jdk-alpine',
      cmd: shWithArgs(`javac "${className}.java" -d . && java -Xmx256m "${className}" "$@"`, args),
      timeout: 20000,
      memory: '512m',
    };
  },
  ruby: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.rb'),
    content: code,
    image: 'ruby:3.3-alpine',
    cmd: ['ruby', 'code.rb', ...args],
    timeout: 10000,
  }),
  perl: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.pl'),
    content: code,
    image: 'perl:slim',
    cmd: ['perl', 'code.pl', ...args],
    timeout: 10000,
  }),
  php: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.php'),
    content: code,
    image: 'php:8.3-cli-alpine',
    cmd: ['php', 'code.php', ...args],
    timeout: 10000,
  }),
  lua: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.lua'),
    content: code,
    image: 'nickblah/lua:5.4-alpine',
    cmd: ['lua', 'code.lua', ...args],
    timeout: 10000,
  }),
  rust: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.rs'),
    content: code,
    image: 'rust:alpine',
    cmd: shWithArgs('rustc -o a.out code.rs && ./a.out "$@"', args),
    timeout: 30000,
    memory: '512m',
  }),
  mips: (code, tmpDir) => ({
    file: join(tmpDir, 'code.asm'),
    content: code,
    image: 'eclipse-temurin:25-jre-alpine',
    cmd: ['java', '-jar', '/app/mips.jar', 'code.asm'],
    timeout: 10000,
    extraFlags: ['-v', `${MIPS_JAR}:/app/mips.jar:ro`],
  }),
};

export async function run(language, code, args = [], stdin = '') {
  if (!(language in RUNNERS)) return { output: `Unsupported language: ${language}`, exitCode: 1 };
  const tag = `runner_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const tmpDir = join(tmpdir(), tag);
  const cleanup = () => rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  try {
    await mkdir(tmpDir);
    const { file, content, image, cmd, timeout, memory, extraFlags } = RUNNERS[language](code, tmpDir, args);
    await writeFile(file, content, 'utf8');
    return await dockerRun(image, tmpDir, cmd, timeout, memory, extraFlags, stdin);
  } catch (err) {
    return { output: err.message ?? 'Internal error', exitCode: 1 };
  } finally {
    cleanup();
  }
}
