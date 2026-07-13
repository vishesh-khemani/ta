import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RUNNERS } from '../server/runner.mjs';

test('mips runner writes an .asm file', () => {
  const { file } = RUNNERS.mips('addi $t0, $zero, 1', '/tmp/some-dir');
  assert.equal(file, '/tmp/some-dir/code.asm');
});

test('mips runner invokes the bundled jar against the written file', () => {
  const { cmd } = RUNNERS.mips('addi $t0, $zero, 1', '/tmp/some-dir');
  assert.deepEqual(cmd, ['java', '-jar', '/app/mips.jar', 'code.asm']);
});

test('mips runner mounts mips.jar read-only at /app/mips.jar', () => {
  const { extraFlags } = RUNNERS.mips('addi $t0, $zero, 1', '/tmp/some-dir');
  const mountIdx = extraFlags.indexOf('-v');
  assert.ok(mountIdx !== -1, 'expected a -v mount flag');
  const mount = extraFlags[mountIdx + 1];
  assert.ok(mount.endsWith('mips.jar:/app/mips.jar:ro'), `unexpected mount spec: ${mount}`);
});
