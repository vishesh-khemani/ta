import { mkdir, writeFile, rm, readdir, readFile } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkDockerAvailable, dockerRun, shWithArgs } from '../../../shared/server/dockerSandbox.mjs';

const TOYSCRIPT_JAR = join(fileURLToPath(new URL('.', import.meta.url)), 'toyscript.jar');
const ARCHSIM_JAR = join(fileURLToPath(new URL('.', import.meta.url)), 'archsim.jar');

checkDockerAvailable();

// Java 21+ "unnamed class" style: `void main()` / `static void main(String[] args)`
// with no public/static modifiers. Matched only when hasMain (below) is false, since
// "public static void main(...)" also contains "static void main(...)" as a substring.
const bareMainRe = /\b(?:static\s+)?void\s+main\s*\(\s*(?:String\s*(?:\[\s*\]|\.\.\.)\s*\w*\s*)?\)/;

// Java code must declare its own top-level class; snippets are not wrapped.
function prepareJava(code) {
  const classMatch = code.match(/(?:public\s+|private\s+|protected\s+|abstract\s+|final\s+)*(?:class|record|interface|enum)\s+(\w+)/);
  if (!classMatch) {
    throw new Error('Java code must define a class, e.g.\n\npublic class Main {\n  public static void main(String[] args) {\n  }\n}');
  }
  const hasMain = /\bpublic\s+static\s+(?:final\s+)?void\s+main\s*\(|static\s+public\s+(?:final\s+)?void\s+main\s*\(/.test(code);
  if (!hasMain && bareMainRe.test(code)) {
    return {
      code: code.replace(bareMainRe, 'public static void main(String[] args)'),
      className: classMatch[1],
    };
  }
  return { code, className: classMatch[1] };
}

// C++ code must define its own main function; snippets are not wrapped.
function checkCppHasMain(code) {
  if (!/\bint\s+main\s*\(/.test(code)) {
    throw new Error('C++ code must define a main function, e.g.\n\n#include <iostream>\n\nint main() {\n  return 0;\n}');
  }
  return code;
}

// C code must define its own main function; snippets are not wrapped.
function checkCHasMain(code) {
  if (!/\bint\s+main\s*\(/.test(code)) {
    throw new Error('C code must define a main function, e.g.\n\n#include <stdio.h>\n\nint main(void) {\n  return 0;\n}');
  }
  return code;
}

// Extra source files (`sources`) are supported only for these languages, with
// these extensions. C and C++ headers are written but not passed to the compiler.
export const SOURCE_EXTENSIONS = {
  java: ['.java'],
  cpp:  ['.cpp', '.cc', '.h', '.hpp'],
  c:    ['.c', '.h'],
};
const CPP_UNIT_RE = /\.(?:cpp|cc)$/;
const C_UNIT_RE = /\.c$/;

// Source names are validated by the handler ([A-Za-z0-9_.-]), so quoting is enough.
const quoteNames = names => names.map(n => `"${n}"`).join(' ');

function wrapArmCortexMIfNeeded(code) {
  if (/\.section\s+\.vectors/.test(code)) return code;

  return [
    '.syntax unified',
    '.section .vectors',
    'vector_table:',
    '    .word 0x20005000        @ initial SP (top of SRAM, cortex-m3/stm32vl)',
    '    .word reset_handler + 1 @ +1 sets the Thumb bit',
    '',
    '.section .text',
    '.align 1',
    '.thumb_func',
    '.type reset_handler, %function',
    'reset_handler:',
    ...code.split('\n').map(l => '    ' + l),
    '    b done',
    'done:',
    '    mov r0, #0x18      @ SYS_EXIT',
    '    ldr r1, =0x20026   @ ADP_Stopped_ApplicationExit',
    '    bkpt 0xAB          @ ARM semihosting exit trap',
    '    b done             @ safety net',
    '',
  ].join('\n');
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
  cpp: (code, tmpDir, args = [], sources = []) => {
    const units = ['code.cpp', ...sources.map(s => s.name).filter(n => CPP_UNIT_RE.test(n))];
    return {
      file: join(tmpDir, 'code.cpp'),
      content: checkCppHasMain(code),
      image: 'gcc:13',
      cmd: shWithArgs(`g++ -o a.out ${quoteNames(units)} && ./a.out "$@"`, args),
      timeout: sources.length ? 30000 : 20000,
      memory: '512m',
    };
  },
  // Compiled as C11, not as C++: no casts needed on malloc, no C++ keywords.
  // -lm comes after the sources so <math.h> functions link.
  c: (code, tmpDir, args = [], sources = []) => {
    const units = ['code.c', ...sources.map(s => s.name).filter(n => C_UNIT_RE.test(n))];
    return {
      file: join(tmpDir, 'code.c'),
      content: checkCHasMain(code),
      image: 'gcc:13',
      cmd: shWithArgs(`gcc -std=c11 -o a.out ${quoteNames(units)} -lm && ./a.out "$@"`, args),
      timeout: sources.length ? 30000 : 20000,
      memory: '512m',
    };
  },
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
  java: (code, tmpDir, args = [], sources = []) => {
    const { code: prepared, className } = prepareJava(code);
    const units = [`${className}.java`, ...sources.map(s => s.name)];
    return {
      file: join(tmpDir, `${className}.java`),
      content: prepared,
      image: 'eclipse-temurin:21-jdk-alpine',
      cmd: shWithArgs(`javac ${quoteNames(units)} -d . && java -Xmx256m "${className}" "$@"`, args),
      timeout: sources.length ? 30000 : 20000,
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
    cmd: ['java', '-jar', '/app/archsim.jar', 'mips', 'code.asm'],
    timeout: 10000,
    extraFlags: ['-v', `${ARCHSIM_JAR}:/app/archsim.jar:ro`],
  }),
  legv8: (code, tmpDir) => ({
    file: join(tmpDir, 'code.asm'),
    content: code,
    image: 'eclipse-temurin:25-jre-alpine',
    cmd: ['java', '-jar', '/app/archsim.jar', 'legv8', 'code.asm'],
    timeout: 10000,
    extraFlags: ['-v', `${ARCHSIM_JAR}:/app/archsim.jar:ro`],
  }),
  armcortexm: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.S'),
    content: wrapArmCortexMIfNeeded(code),
    image: 'ta-qemu-arm-cortexm:latest',
    cmd: shWithArgs(
      'arm-none-eabi-as -mthumb -mcpu=cortex-m3 -o code.o code.S && ' +
      'arm-none-eabi-ld -T /app/map.ld code.o -o code.elf && ' +
      'qemu-system-arm -M stm32vldiscovery -cpu cortex-m3 -nographic ' +
      '-monitor null -serial null -semihosting -singlestep -d cpu,in_asm -kernel code.elf',
      args
    ),
    timeout: 15000,
    memory: '256m',
  }),
};

// Quotes a word for display only when the shell would need it.
const shellQuote = w => /^[A-Za-z0-9_./=:,+@%-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`;

// The shell commands a runner's `cmd` runs, one per step, for showing on the
// runner page: an `sh -c` script (see shWithArgs) is split at `&&`, with its
// "$@" filled in with the arguments and quotes dropped from plain names;
// any other cmd is one command. Each step shows where its streams go (the
// page's output panes): compile steps `2> stderr`, where their errors land,
// and the last step (the program itself) `< stdin` when there is input (the
// page's Stdin used), then `> stdout 2> stderr`.
export function commandLines(cmd, { stdin = '' } = {}) {
  let steps;
  if (cmd[0] === 'sh' && cmd[1] === '-c') {
    const args = cmd.slice(4).map(shellQuote).join(' ');
    steps = cmd[2].split(/\s+&&\s+/).map(step => step
      .replace(/\s*"\$@"/, args ? ` ${args}` : '')
      .replace(/"([A-Za-z0-9_.-]+)"/g, '$1'));
  } else {
    steps = [cmd.map(shellQuote).join(' ')];
  }
  const last = steps.length - 1;
  return steps.map((step, i) => i < last
    ? `${step} 2> stderr`
    : `${step}${stdin ? ' < stdin' : ''} > stdout 2> stderr`);
}

const MAX_WORKDIR_FILES = 20;
const MAX_WORKDIR_FILE_BYTES = 64 * 1024;

// Errors raised before the program runs are reported on stderr.
function failure(message) {
  return { output: message, stdout: '', stderr: message, exitCode: 1, files: [] };
}

// Text files left in the working directory after the run, so the runner page can
// show what the program wrote. Skips the source files (`sourceNames`, one name or
// a list), dotfiles, subdirectories and binaries (compiled classes, executables);
// large files are cut off.
export async function collectWorkdirFiles(tmpDir, sourceNames) {
  const skip = new Set([sourceNames].flat());
  const entries = await readdir(tmpDir, { withFileTypes: true });
  const names = entries
    .filter(e => e.isFile() && !skip.has(e.name) && !e.name.startsWith('.'))
    .map(e => e.name)
    .sort()
    .slice(0, MAX_WORKDIR_FILES);
  const files = [];
  for (const name of names) {
    const buf = await readFile(join(tmpDir, name));
    if (buf.includes(0)) continue;
    const truncated = buf.length > MAX_WORKDIR_FILE_BYTES;
    files.push({ name, content: buf.subarray(0, MAX_WORKDIR_FILE_BYTES).toString('utf8'), truncated });
  }
  return files;
}

// Checks extra source files against the language's allowed extensions; returns
// an error message, or null when they are fine.
function checkSources(language, sources) {
  if (!sources.length) return null;
  const exts = SOURCE_EXTENSIONS[language];
  if (!exts) return `${language} programs can't have extra source files`;
  const bad = sources.find(s => !exts.some(ext => s.name.endsWith(ext)));
  if (bad) return `Source file ${bad.name} must end in ${exts.join(', ')}`;
  return null;
}

// `files` ([{ name, content }], names already validated by the handler) are
// written next to the source file, so the program can open them by name.
// `sources` (same shape) are extra source files compiled with `code`, which
// stays the entry file (Java, C++ and C only). The result's `files` holds the
// working directory's text files after the run, without the sources, and
// `commands` the compile and run commands (see commandLines).
export async function run(language, code, args = [], stdin = '', files = [], sources = []) {
  if (!(language in RUNNERS)) return failure(`Unsupported language: ${language}`);
  const sourceError = checkSources(language, sources);
  if (sourceError) return failure(sourceError);
  const tag = `runner_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const tmpDir = join(tmpdir(), tag);
  const cleanup = () => rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  try {
    await mkdir(tmpDir);
    const { file, content, image, cmd, timeout, memory, extraFlags } = RUNNERS[language](code, tmpDir, args, sources);
    const entryName = basename(file);
    const clash = [...files, ...sources].find(f => f.name === entryName);
    if (clash) return failure(`File name ${clash.name} is reserved for the program's source`);
    const sourceNames = new Set(sources.map(s => s.name));
    const dataClash = files.find(f => sourceNames.has(f.name));
    if (dataClash) return failure(`File name ${dataClash.name} is already used by a source file`);
    for (const f of [...files, ...sources]) await writeFile(join(tmpDir, f.name), f.content, 'utf8');
    await writeFile(file, content, 'utf8');
    const result = await dockerRun(image, tmpDir, cmd, timeout, memory, extraFlags, stdin);
    return {
      ...result,
      files: await collectWorkdirFiles(tmpDir, [entryName, ...sourceNames]),
      commands: commandLines(cmd, { stdin }),
    };
  } catch (err) {
    return failure(err.message ?? 'Internal error');
  } finally {
    cleanup();
  }
}
