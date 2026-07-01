import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOYSCRIPT_JAR = join(fileURLToPath(new URL('.', import.meta.url)), 'toyscript.jar');

execFile('docker', ['version'], { timeout: 5000 }, err => {
  if (err) console.error('Docker unavailable — execution will fail:', err.message);
});

const BASE_FLAGS = [
  '--rm',
  '--network', 'none',
  '--cpus', '0.5',
  '--pids-limit', '64',
  '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--read-only',
  '--tmpfs', '/tmp:rw,nosuid,size=256m',
];

function dockerRun(image, tmpDir, cmd, timeout, memory = '256m', extraFlags = []) {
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
    execFile('docker', args, { timeout, maxBuffer: 100 * 1024 },
      (err, stdout, stderr) => resolve(finish(err, stdout, stderr)));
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

export const RUNNERS = {
  javascript: (code, tmpDir) => ({
    file: join(tmpDir, 'code.js'),
    content: code,
    image: 'node:20-alpine',
    cmd: ['node', '--max-old-space-size=256', 'code.js'],
    timeout: 10000,
  }),
  js: (...a) => RUNNERS.javascript(...a),
  python: (code, tmpDir) => ({
    file: join(tmpDir, 'code.py'),
    content: code,
    image: 'python:3.12-alpine',
    cmd: ['python3', 'code.py'],
    timeout: 10000,
  }),
  scheme: (code, tmpDir) => ({
    file: join(tmpDir, 'code.scm'),
    content: code,
    image: 'schemers/guile',
    cmd: ['guile', '--no-auto-compile', 'code.scm'],
    timeout: 10000,
    extraFlags: ['--platform', 'linux/amd64'],
  }),
  toyscript: (code, tmpDir) => ({
    file: join(tmpDir, 'code.toy'),
    content: code,
    image: 'eclipse-temurin:25-jre-alpine',
    cmd: ['java', '-Xmx256m', '-jar', '/app/toyscript.jar', 'code.toy'],
    timeout: 10000,
    extraFlags: ['-v', `${TOYSCRIPT_JAR}:/app/toyscript.jar:ro`],
  }),
  cpp: (code, tmpDir) => ({
    file: join(tmpDir, 'code.cpp'),
    content: wrapCppIfNeeded(code),
    image: 'gcc:13',
    cmd: ['sh', '-c', 'g++ -o a.out code.cpp && ./a.out'],
    timeout: 20000,
    memory: '512m',
  }),
  typescript: (code, tmpDir) => ({
    file: join(tmpDir, 'code.ts'),
    content: code,
    image: 'node:22-alpine',
    cmd: ['node', '--experimental-strip-types', '--max-old-space-size=256', 'code.ts'],
    timeout: 10000,
  }),
  swift: (code, tmpDir) => ({
    file: join(tmpDir, 'code.swift'),
    content: code,
    image: 'swift:6.1',
    cmd: ['sh', '-c', 'swiftc -o a.out code.swift && ./a.out'],
    timeout: 30000,
    memory: '512m',
    extraFlags: ['--tmpfs', '/root/.cache:rw,nosuid,size=256m'],
  }),
  java: (code, tmpDir) => {
    const { code: wrapped, className } = wrapJavaIfNeeded(code);
    return {
      file: join(tmpDir, `${className}.java`),
      content: wrapped,
      image: 'eclipse-temurin:21-jdk-alpine',
      cmd: ['sh', '-c', `javac "${className}.java" -d . && java -Xmx256m "${className}"`],
      timeout: 20000,
      memory: '512m',
    };
  },
  ruby: (code, tmpDir) => ({
    file: join(tmpDir, 'code.rb'),
    content: code,
    image: 'ruby:3.3-alpine',
    cmd: ['ruby', 'code.rb'],
    timeout: 10000,
  }),
  perl: (code, tmpDir) => ({
    file: join(tmpDir, 'code.pl'),
    content: code,
    image: 'perl:slim',
    cmd: ['perl', 'code.pl'],
    timeout: 10000,
  }),
  php: (code, tmpDir) => ({
    file: join(tmpDir, 'code.php'),
    content: code,
    image: 'php:8.3-cli-alpine',
    cmd: ['php', 'code.php'],
    timeout: 10000,
  }),
  lua: (code, tmpDir) => ({
    file: join(tmpDir, 'code.lua'),
    content: code,
    image: 'nickblah/lua:5.4-alpine',
    cmd: ['lua', 'code.lua'],
    timeout: 10000,
  }),
  rust: (code, tmpDir) => ({
    file: join(tmpDir, 'code.rs'),
    content: code,
    image: 'rust:alpine',
    cmd: ['sh', '-c', 'rustc -o a.out code.rs && ./a.out'],
    timeout: 30000,
    memory: '512m',
  }),
};

export async function run(language, code) {
  if (!(language in RUNNERS)) return { output: `Unsupported language: ${language}`, exitCode: 1 };
  const tag = `runner_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const tmpDir = join(tmpdir(), tag);
  const cleanup = () => rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  try {
    await mkdir(tmpDir);
    const { file, content, image, cmd, timeout, memory, extraFlags } = RUNNERS[language](code, tmpDir);
    await writeFile(file, content, 'utf8');
    return await dockerRun(image, tmpDir, cmd, timeout, memory, extraFlags);
  } catch (err) {
    return { output: err.message ?? 'Internal error', exitCode: 1 };
  } finally {
    cleanup();
  }
}
