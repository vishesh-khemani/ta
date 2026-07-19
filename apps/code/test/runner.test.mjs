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
