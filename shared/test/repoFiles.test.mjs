import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {
  normalizeRepoPath, resolveRepoPath, buildTree, readRepoFile, writeRepoFile, RepoPathError,
} from '../server/repoFiles.mjs';

function tmpRepo() {
  const d = path.join(os.tmpdir(), `repofiles-test-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(path.join(d, 'src'), { recursive: true });
  fs.mkdirSync(path.join(d, '.git'), { recursive: true });
  fs.writeFileSync(path.join(d, 'src', 'A.java'), 'class A {}');
  fs.writeFileSync(path.join(d, '.git', 'config'), '[core]');
  return d;
}

function cleanup(d) {
  fs.rmSync(d, { recursive: true, force: true });
}

test('normalizeRepoPath canonicalizes relative paths', () => {
  assert.equal(normalizeRepoPath('src/A.java'), 'src/A.java');
  assert.equal(normalizeRepoPath('./src/A.java'), 'src/A.java');
  assert.equal(normalizeRepoPath('src/x/../A.java'), 'src/A.java');
  assert.equal(normalizeRepoPath('src//A.java'), 'src/A.java');
});

test('normalizeRepoPath rejects escapes, absolute paths and .git', () => {
  for (const p of ['', '.', '..', '../x', 'src/../../x', '/etc/passwd', '.git/config', '.git', 'a\0b']) {
    assert.equal(normalizeRepoPath(p), null, p);
  }
});

test('resolveRepoPath refuses a symlink that escapes the repo', () => {
  const d = tmpRepo();
  try {
    fs.symlinkSync('/etc/hosts', path.join(d, 'src', 'leak.txt'));
    assert.throws(() => resolveRepoPath(d, 'src/leak.txt'), RepoPathError);
  } finally { cleanup(d); }
});

test('resolveRepoPath refuses a path through a symlinked directory', () => {
  const d = tmpRepo();
  try {
    fs.symlinkSync('/etc', path.join(d, 'etc'));
    assert.throws(() => resolveRepoPath(d, 'etc/hosts'), RepoPathError);
  } finally { cleanup(d); }
});

test('buildTree skips .git and lists dirs first', () => {
  const d = tmpRepo();
  try {
    fs.writeFileSync(path.join(d, 'README.md'), '# hi');
    const tree = buildTree(d);
    assert.deepEqual(tree.map(n => n.name), ['src', 'README.md']);
    assert.equal(tree[0].children[0].path, 'src/A.java');
  } finally { cleanup(d); }
});

test('readRepoFile returns content, and flags binary files', () => {
  const d = tmpRepo();
  try {
    assert.deepEqual(readRepoFile(d, 'src/A.java'), { content: 'class A {}' });
    fs.writeFileSync(path.join(d, 'bin'), Buffer.from([1, 0, 2]));
    assert.deepEqual(readRepoFile(d, 'bin'), { binary: true });
  } finally { cleanup(d); }
});

test('readRepoFile refuses .git contents', () => {
  const d = tmpRepo();
  try {
    assert.throws(() => readRepoFile(d, '.git/config'), { status: 403 });
  } finally { cleanup(d); }
});

test('writeRepoFile overwrites an existing file', () => {
  const d = tmpRepo();
  try {
    writeRepoFile(d, 'src/A.java', 'class A { int x; }');
    assert.equal(fs.readFileSync(path.join(d, 'src', 'A.java'), 'utf8'), 'class A { int x; }');
  } finally { cleanup(d); }
});

test('writeRepoFile will not create new files', () => {
  const d = tmpRepo();
  try {
    assert.throws(() => writeRepoFile(d, 'src/New.java', 'x'), { status: 404 });
    assert.equal(fs.existsSync(path.join(d, 'src', 'New.java')), false);
  } finally { cleanup(d); }
});

test('writeRepoFile refuses oversized content', () => {
  const d = tmpRepo();
  try {
    assert.throws(() => writeRepoFile(d, 'src/A.java', 'x'.repeat(1024 * 1024 + 1)), { status: 413 });
  } finally { cleanup(d); }
});
