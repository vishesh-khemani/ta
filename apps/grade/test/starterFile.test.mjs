import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { readStarterFile } from '../server/starterFile.mjs';

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, env });

function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'starter-'));
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

test('reads a file as it was at the first commit', () => withRepo(async dir => {
  git(dir, 'init', '--quiet');
  writeFileSync(join(dir, 'Q1.java'), 'class Q1 {\n  // TODO\n}\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '--quiet', '-m', 'starter');
  writeFileSync(join(dir, 'Q1.java'), 'class Q1 {\n  int x;\n}\n');
  writeFileSync(join(dir, 'New.java'), 'class New {}\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '--quiet', '-m', 'work');

  assert.deepEqual(await readStarterFile(dir, 'Q1.java'), { content: 'class Q1 {\n  // TODO\n}\n' });
  assert.deepEqual(await readStarterFile(dir, 'New.java'), { missing: true });
}));

test('no history or a bad path gives null', () => withRepo(async dir => {
  assert.equal(await readStarterFile(dir, 'Q1.java'), null);
  git(dir, 'init', '--quiet');
  assert.equal(await readStarterFile(dir, 'Q1.java'), null);
  assert.equal(await readStarterFile(dir, '../etc/passwd'), null);
  assert.equal(await readStarterFile(dir, '.git/config'), null);
}));
