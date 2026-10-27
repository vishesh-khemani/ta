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
  cpp: (code, tmpDir, args = []) => ({
    file: join(tmpDir, 'code.cpp'),
    content: checkCppHasMain(code),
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
    const { code: prepared, className } = prepareJava(code);
    return {
      file: join(tmpDir, `${className}.java`),
      content: prepared,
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

const MAX_WORKDIR_FILES = 20;
const MAX_WORKDIR_FILE_BYTES = 64 * 1024;

// Errors raised before the program runs are reported on stderr.
function failure(message) {
  return { output: message, stdout: '', stderr: message, exitCode: 1, files: [] };
}

// Text files left in the working directory after the run, so the runner page can
// show what the program wrote. Skips the source file, dotfiles, subdirectories and
// binaries (compiled classes, executables); large files are cut off.
export async function collectWorkdirFiles(tmpDir, sourceName) {
  const entries = await readdir(tmpDir, { withFileTypes: true });
  const names = entries
    .filter(e => e.isFile() && e.name !== sourceName && !e.name.startsWith('.'))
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

// `files` ([{ name, content }], names already validated by the handler) are
// written next to the source file, so the program can open them by name. The
// result's `files` holds the working directory's text files after the run.
export async function run(language, code, args = [], stdin = '', files = []) {
  if (!(language in RUNNERS)) return failure(`Unsupported language: ${language}`);
  const tag = `runner_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const tmpDir = join(tmpdir(), tag);
  const cleanup = () => rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  try {
    await mkdir(tmpDir);
    const { file, content, image, cmd, timeout, memory, extraFlags } = RUNNERS[language](code, tmpDir, args);
    const clash = files.find(f => f.name === basename(file));
    if (clash) return failure(`File name ${clash.name} is reserved for the program's source`);
    for (const f of files) await writeFile(join(tmpDir, f.name), f.content, 'utf8');
    await writeFile(file, content, 'utf8');
    const result = await dockerRun(image, tmpDir, cmd, timeout, memory, extraFlags, stdin);
    return { ...result, files: await collectWorkdirFiles(tmpDir, basename(file)) };
  } catch (err) {
    return failure(err.message ?? 'Internal error');
  } finally {
    cleanup();
  }
}
