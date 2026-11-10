import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shWithArgs, finish, BASE_FLAGS, mergeFlags } from '../server/dockerSandbox.mjs';

test('shWithArgs wraps a script for sh -c and rides args in as argv, not string interpolation', () => {
  assert.deepEqual(
    shWithArgs('g++ -o a.out code.cpp && ./a.out "$@"', ['1', '2']),
    ['sh', '-c', 'g++ -o a.out code.cpp && ./a.out "$@"', '_', '1', '2'],
  );
});

test('shWithArgs works with no args', () => {
  assert.deepEqual(shWithArgs('echo hi', []), ['sh', '-c', 'echo hi', '_']);
});

test('finish trims and concatenates stdout+stderr on success', () => {
  const { output, exitCode } = finish(null, '  hello  ', 'world\n');
  assert.equal(output, 'hello  world');
  assert.equal(exitCode, 0);
});

test('finish keeps stdout and stderr apart, trimming trailing whitespace', () => {
  const { stdout, stderr } = finish(null, '  hello\n', 'oops\n');
  assert.equal(stdout, '  hello');
  assert.equal(stderr, 'oops');
});

test('finish reports "(no output)" when both streams are empty', () => {
  const { output } = finish(null, '', '');
  assert.equal(output, '(no output)');
});

test('finish maps a killed (timed out) process to exit code 124', () => {
  const { exitCode } = finish({ killed: true }, '', '');
  assert.equal(exitCode, 124);
});

test('finish preserves the process exit code on non-timeout failure', () => {
  const { exitCode } = finish({ killed: false, code: 2 }, '', '');
  assert.equal(exitCode, 2);
});

test('BASE_FLAGS locks the sandbox down: no network, dropped caps, read-only root', () => {
  assert.ok(BASE_FLAGS.includes('--network'));
  assert.ok(BASE_FLAGS.includes('none'));
  assert.ok(BASE_FLAGS.includes('--cap-drop'));
  assert.ok(BASE_FLAGS.includes('ALL'));
  assert.ok(BASE_FLAGS.includes('--read-only'));
});

test('mergeFlags drops an overridden base flag and its value', () => {
  const merged = mergeFlags(['--rm', '--cpus', '0.5', '--pids-limit', '64'], ['--pids-limit', '512']);
  assert.deepEqual(merged, ['--rm', '--cpus', '0.5', '--pids-limit', '512']);
});

test('mergeFlags keeps base flags that are not overridable', () => {
  const merged = mergeFlags(BASE_FLAGS, ['--network', 'bridge']);
  assert.equal(merged.filter(f => f === '--network').length, 2);
});
