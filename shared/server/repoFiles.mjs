import { readdirSync, readFileSync, writeFileSync, statSync, lstatSync, realpathSync, existsSync } from 'fs';
import { join, resolve, sep, posix, isAbsolute } from 'path';

export const MAX_FILE_BYTES = 1024 * 1024;

export class RepoPathError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// Repo-relative path in canonical form ('src/A.java'), or null when it is
// empty, absolute, escapes the repo or points into .git.
export function normalizeRepoPath(relPath) {
  if (typeof relPath !== 'string' || relPath === '' || relPath.includes('\0')) return null;
  const unixPath = relPath.replaceAll('\\', '/');
  if (isAbsolute(unixPath) || unixPath.startsWith('/')) return null;
  const normalized = posix.normalize(unixPath).replace(/\/+$/, '');
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null;
  if (normalized === '.git' || normalized.startsWith('.git/')) return null;
  return normalized;
}

// Absolute path for relPath inside repoDir. The string check alone isn't
// enough: a student can commit a symlink, so existing targets are also
// resolved through realpath and symlinks themselves are refused.
export function resolveRepoPath(repoDir, relPath) {
  const normalized = normalizeRepoPath(relPath);
  if (!normalized) throw new RepoPathError('forbidden', 403);
  const realRepo = realpathSync(repoDir);
  const absFile = resolve(realRepo, normalized);
  if (!absFile.startsWith(realRepo + sep)) throw new RepoPathError('forbidden', 403);
  if (existsSync(absFile)) {
    if (lstatSync(absFile).isSymbolicLink()) throw new RepoPathError('forbidden', 403);
    if (!realpathSync(absFile).startsWith(realRepo + sep)) throw new RepoPathError('forbidden', 403);
  }
  return absFile;
}

export function buildTree(repoDir) {
  const walk = (dir) => {
    return readdirSync(dir, { withFileTypes: true })
      .filter(e => e.name !== '.git' && (e.isDirectory() || e.isFile()))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      })
      .map(e => {
        const full = join(dir, e.name);
        const path = full.slice(repoDir.length + 1);
        if (e.isDirectory()) return { name: e.name, path, type: 'dir', children: walk(full) };
        return { name: e.name, path, type: 'file' };
      });
  };
  return walk(repoDir);
}

// { content } | { tooBig: true } | { binary: true }; throws ENOENT errors
// through and RepoPathError for paths outside the repo.
export function readRepoFile(repoDir, relPath) {
  const absFile = resolveRepoPath(repoDir, relPath);
  const { size } = statSync(absFile);
  if (size > MAX_FILE_BYTES) return { tooBig: true };
  const buf = readFileSync(absFile);
  for (let i = 0; i < Math.min(buf.length, 8000); i++) {
    if (buf[i] === 0) return { binary: true };
  }
  return { content: buf.toString('utf8') };
}

// Overwrites an existing text file; new files can't be created this way.
export function writeRepoFile(repoDir, relPath, content) {
  if (typeof content !== 'string') throw new RepoPathError('content must be a string', 400);
  if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) throw new RepoPathError('file too large', 413);
  const absFile = resolveRepoPath(repoDir, relPath);
  if (!existsSync(absFile) || !statSync(absFile).isFile()) throw new RepoPathError('not found', 404);
  writeFileSync(absFile, content, 'utf8');
}
