import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUNNERS, run, collectWorkdirFiles, commandLines } from '../server/runner.mjs';

test('mips runner writes an .asm file', () => {
  const { file } = RUNNERS.mips('addi $t0, $zero, 1', '/tmp/some-dir');
  assert.equal(file, '/tmp/some-dir/code.asm');
});

test('mips runner invokes the bundled jar against the written file', () => {
  const { cmd } = RUNNERS.mips('addi $t0, $zero, 1', '/tmp/some-dir');
  assert.deepEqual(cmd, ['java', '-jar', '/app/archsim.jar', 'mips', 'code.asm']);
});

test('mips runner mounts archsim.jar read-only at /app/archsim.jar', () => {
  const { extraFlags } = RUNNERS.mips('addi $t0, $zero, 1', '/tmp/some-dir');
  const mountIdx = extraFlags.indexOf('-v');
  assert.ok(mountIdx !== -1, 'expected a -v mount flag');
  const mount = extraFlags[mountIdx + 1];
  assert.ok(mount.endsWith('archsim.jar:/app/archsim.jar:ro'), `unexpected mount spec: ${mount}`);
});

test('legv8 runner writes an .asm file', () => {
  const { file } = RUNNERS.legv8('movz x0, #1', '/tmp/some-dir');
  assert.equal(file, '/tmp/some-dir/code.asm');
});

test('legv8 runner invokes the bundled jar against the written file', () => {
  const { cmd } = RUNNERS.legv8('movz x0, #1', '/tmp/some-dir');
  assert.deepEqual(cmd, ['java', '-jar', '/app/archsim.jar', 'legv8', 'code.asm']);
});

test('legv8 runner mounts archsim.jar read-only at /app/archsim.jar', () => {
  const { extraFlags } = RUNNERS.legv8('movz x0, #1', '/tmp/some-dir');
  const mountIdx = extraFlags.indexOf('-v');
  assert.ok(mountIdx !== -1, 'expected a -v mount flag');
  const mount = extraFlags[mountIdx + 1];
  assert.ok(mount.endsWith('archsim.jar:/app/archsim.jar:ro'), `unexpected mount spec: ${mount}`);
});


test('armcortexm runner writes a .S file', () => {
  const { file } = RUNNERS.armcortexm('mov r1, #1', '/tmp/some-dir');
  assert.equal(file, '/tmp/some-dir/code.S');
});

test('armcortexm runner wraps bare code in a vector table and reset handler', () => {
  const { content } = RUNNERS.armcortexm('mov r1, #1', '/tmp/some-dir');
  assert.match(content, /\.section \.vectors/);
  assert.match(content, /reset_handler:/);
  assert.match(content, /^ {4}mov r1, #1$/m);
  assert.match(content, /bkpt 0xAB/);
});

test('armcortexm runner passes through code that already defines .section .vectors', () => {
  const raw = '.section .vectors\nvector_table:\n    .word 0x0\n';
  const { content } = RUNNERS.armcortexm(raw, '/tmp/some-dir');
  assert.equal(content, raw);
});

test('armcortexm runner uses the qemu-arm-cortexm image', () => {
  const { image } = RUNNERS.armcortexm('mov r1, #1', '/tmp/some-dir');
  assert.equal(image, 'ta-qemu-arm-cortexm:latest');
});

test('armcortexm runner assembles, links, and boots the elf under qemu-system-arm', () => {
  const { cmd } = RUNNERS.armcortexm('mov r1, #1', '/tmp/some-dir');
  assert.deepEqual(cmd, [
    'sh',
    '-c',
    'arm-none-eabi-as -mthumb -mcpu=cortex-m3 -o code.o code.S && ' +
      'arm-none-eabi-ld -T /app/map.ld code.o -o code.elf && ' +
      'qemu-system-arm -M stm32vldiscovery -cpu cortex-m3 -nographic ' +
      '-monitor null -serial null -semihosting -singlestep -d cpu,in_asm -kernel code.elf',
    '_',
  ]);
});

test('java runner rejects code without a class definition', () => {
  assert.throws(() => RUNNERS.java('System.out.println(1);', '/tmp/some-dir'), /must define a class/);
});

test('java runner rejects a main method without an enclosing class', () => {
  const code = 'public static void main(String[] args) {\n  System.out.println(1);\n}';
  assert.throws(() => RUNNERS.java(code, '/tmp/some-dir'), /must define a class/);
});

test('java runner passes through a class unchanged and names the file after it', () => {
  const code = 'public class Hello {\n  public static void main(String[] args) {\n    System.out.println(1);\n  }\n}';
  const { file, content } = RUNNERS.java(code, '/tmp/some-dir');
  assert.equal(file, '/tmp/some-dir/Hello.java');
  assert.equal(content, code);
});

test('cpp runner rejects code without a main function', () => {
  assert.throws(() => RUNNERS.cpp('std::cout << 1;', '/tmp/some-dir'), /must define a main function/);
});

test('cpp runner passes through code with main unchanged', () => {
  const code = '#include <iostream>\n\nint main() {\n  std::cout << 1;\n  return 0;\n}';
  const { content } = RUNNERS.cpp(code, '/tmp/some-dir');
  assert.equal(content, code);
});

test('c runner rejects code without a main function', () => {
  assert.throws(() => RUNNERS.c('printf("1");', '/tmp/some-dir'), /C code must define a main function/);
});

test('c runner passes through code with main unchanged and compiles it as C11', () => {
  const code = '#include <stdio.h>\n\nint main(void) {\n  printf("1");\n  return 0;\n}';
  const { content, file, cmd } = RUNNERS.c(code, '/tmp/some-dir');
  assert.equal(content, code);
  assert.equal(file, join('/tmp/some-dir', 'code.c'));
  assert.equal(cmd[2], 'gcc -std=c11 -o a.out "code.c" -lm && ./a.out "$@"');
});

test('c runner compiles .c sources with the entry file but not headers', () => {
  const sources = [{ name: 'stack.h', content: '' }, { name: 'stack.c', content: '' }];
  const { cmd } = RUNNERS.c('int main(void) {}', '/tmp/some-dir', [], sources);
  assert.equal(cmd[2], 'gcc -std=c11 -o a.out "code.c" "stack.c" -lm && ./a.out "$@"');
});

test('run rejects a C source with a C++ extension', async () => {
  const result = await run('c', 'int main(void) {}', [], '', [], [{ name: 'stack.cpp', content: '' }]);
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /stack\.cpp must end in \.c, \.h/);
});

test('commandLines shows the C compile and run steps', () => {
  const { cmd } = RUNNERS.c('int main(void) {}', '/tmp/some-dir');
  assert.deepEqual(commandLines(cmd), ['gcc -std=c11 -o a.out code.c -lm 2> stderr', './a.out > stdout 2> stderr']);
});

test('run rejects a file named like the program source', async () => {
  const result = await run('python', 'print(1)', [], '', [{ name: 'code.py', content: '' }]);
  assert.equal(result.exitCode, 1);
  assert.match(result.output, /code\.py is reserved/);
  assert.match(result.stderr, /code\.py is reserved/);
  assert.equal(result.stdout, '');
});

test('collectWorkdirFiles returns text files, skipping the source, dotfiles, dirs and binaries', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workdir-test-'));
  try {
    await writeFile(join(dir, 'Main.java'), 'class Main {}');
    await writeFile(join(dir, 'out.txt'), 'hello\n');
    await writeFile(join(dir, '.hidden'), 'x');
    await writeFile(join(dir, 'Main.class'), Buffer.from([0xca, 0xfe, 0x00, 0x01]));
    await mkdir(join(dir, '__pycache__'));
    const files = await collectWorkdirFiles(dir, 'Main.java');
    assert.deepEqual(files, [{ name: 'out.txt', content: 'hello\n', truncated: false }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('collectWorkdirFiles cuts off large files and marks them truncated', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workdir-test-'));
  try {
    await writeFile(join(dir, 'big.txt'), 'a'.repeat(70 * 1024));
    const [file] = await collectWorkdirFiles(dir, 'code.py');
    assert.equal(file.truncated, true);
    assert.equal(file.content.length, 64 * 1024);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cpp runner compiles .cpp and .cc sources with the entry file but not headers', () => {
  const sources = [{ name: 'list.h', content: '' }, { name: 'list.cpp', content: '' }, { name: 'util.cc', content: '' }];
  const { cmd } = RUNNERS.cpp('int main() {}', '/tmp/some-dir', [], sources);
  assert.equal(cmd[2], 'g++ -o a.out "code.cpp" "list.cpp" "util.cc" && ./a.out "$@"');
});

test('java runner compiles every source with the entry class and runs the entry class', () => {
  const code = 'public class Main {\n  public static void main(String[] args) {}\n}';
  const { cmd } = RUNNERS.java(code, '/tmp/some-dir', ['x'], [{ name: 'Node.java', content: '' }]);
  assert.deepEqual(cmd, ['sh', '-c', 'javac "Main.java" "Node.java" -d . && java -Xmx256m "Main" "$@"', '_', 'x']);
});

test('run rejects a source with the wrong extension', async () => {
  const result = await run('cpp', 'int main() {}', [], '', [], [{ name: 'list.txt', content: '' }]);
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /list\.txt must end in \.cpp/);
});

test('run rejects extra sources for languages without multi-file support', async () => {
  const result = await run('python', 'print(1)', [], '', [], [{ name: 'util.py', content: '' }]);
  assert.match(result.stderr, /python programs can't have extra source files/);
});

test('run rejects a source named like the entry file', async () => {
  const code = 'public class Main {\n  public static void main(String[] args) {}\n}';
  const result = await run('java', code, [], '', [], [{ name: 'Main.java', content: '' }]);
  assert.match(result.stderr, /Main\.java is reserved/);
});

test('run rejects a data file named like a source', async () => {
  const result = await run('cpp', 'int main() {}', [], '', [{ name: 'list.h', content: '' }], [{ name: 'list.h', content: '' }]);
  assert.match(result.stderr, /list\.h is already used by a source file/);
});

test('collectWorkdirFiles skips every listed source name', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workdir-test-'));
  try {
    await writeFile(join(dir, 'code.cpp'), 'int main() {}');
    await writeFile(join(dir, 'list.h'), '#pragma once');
    await writeFile(join(dir, 'out.txt'), 'ok');
    const files = await collectWorkdirFiles(dir, ['code.cpp', 'list.h']);
    assert.deepEqual(files.map(f => f.name), ['out.txt']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('commandLines splits a shell script into steps and fills in the args', () => {
  const code = 'public class Main {\n  public static void main(String[] args) {}\n}';
  const { cmd } = RUNNERS.java(code, '/tmp/some-dir', ['x', 'two words'], [{ name: 'Node.java', content: '' }]);
  assert.deepEqual(commandLines(cmd), [
    'javac Main.java Node.java -d . 2> stderr',
    "java -Xmx256m Main x 'two words' > stdout 2> stderr",
  ]);
});

test('commandLines drops the args placeholder when there are none', () => {
  const { cmd } = RUNNERS.cpp('int main() {}', '/tmp/some-dir');
  assert.deepEqual(commandLines(cmd), ['g++ -o a.out code.cpp 2> stderr', './a.out > stdout 2> stderr']);
});

test('commandLines shows a plain command as one line', () => {
  const { cmd } = RUNNERS.python('print(1)', '/tmp/some-dir', ["it's"]);
  assert.deepEqual(commandLines(cmd), [`python3 code.py 'it'\\''s' > stdout 2> stderr`]);
});

test('commandLines pipes stdin into the program when there is input', () => {
  const { cmd } = RUNNERS.rust('fn main() {}', '/tmp/some-dir');
  assert.deepEqual(commandLines(cmd, { stdin: '3\n4\n' }), [
    'rustc -o a.out code.rs 2> stderr',
    './a.out < stdin > stdout 2> stderr',
  ]);
});
