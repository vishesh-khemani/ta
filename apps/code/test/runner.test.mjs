import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RUNNERS } from '../server/runner.mjs';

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

test('arm32 runner writes an .asm file', () => {
  const { file } = RUNNERS.arm32('mov r0, #1', '/tmp/some-dir');
  assert.equal(file, '/tmp/some-dir/code.asm');
});

test('arm32 runner invokes the bundled jar against the written file', () => {
  const { cmd } = RUNNERS.arm32('mov r0, #1', '/tmp/some-dir');
  assert.deepEqual(cmd, ['java', '-jar', '/app/archsim.jar', 'arm32', 'code.asm']);
});

test('arm32 runner mounts archsim.jar read-only at /app/archsim.jar', () => {
  const { extraFlags } = RUNNERS.arm32('mov r0, #1', '/tmp/some-dir');
  const mountIdx = extraFlags.indexOf('-v');
  assert.ok(mountIdx !== -1, 'expected a -v mount flag');
  const mount = extraFlags[mountIdx + 1];
  assert.ok(mount.endsWith('archsim.jar:/app/archsim.jar:ro'), `unexpected mount spec: ${mount}`);
});

test('thumb2 runner writes an .asm file', () => {
  const { file } = RUNNERS.thumb2('mov r0, #1', '/tmp/some-dir');
  assert.equal(file, '/tmp/some-dir/code.asm');
});

test('thumb2 runner invokes the bundled jar against the written file', () => {
  const { cmd } = RUNNERS.thumb2('mov r0, #1', '/tmp/some-dir');
  assert.deepEqual(cmd, ['java', '-jar', '/app/archsim.jar', 'thumb2', 'code.asm']);
});

test('thumb2 runner mounts archsim.jar read-only at /app/archsim.jar', () => {
  const { extraFlags } = RUNNERS.thumb2('mov r0, #1', '/tmp/some-dir');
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
