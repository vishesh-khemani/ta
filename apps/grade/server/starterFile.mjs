import { execFile } from 'child_process';
import { promisify } from 'util';
import { MAX_FILE_BYTES, normalizeRepoPath } from '../../../shared/server/repoFiles.mjs';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 15_000;

// Runs git in repoDir without inheriting GIT_* variables, which (inside a git
// hook, say) would point it at another repo.
function git(repoDir, args, opts = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return execFileAsync('git', args, { cwd: repoDir, env, timeout: GIT_TIMEOUT_MS, ...opts });
}

// A file as the student got it: at the repo's first commit, which GitHub
// Classroom makes from the template. { content } | { missing } (not in the
// starter) | { binary } | { tooBig }, or null when there is no history to
// compare with (not a git repo, no commits, or a bad path).
export async function readStarterFile(repoDir, relPath) {
  const path = normalizeRepoPath(relPath);
  if (!path) return null;
  let root;
  try {
    const { stdout } = await git(repoDir, ['rev-list', '--max-parents=0', 'HEAD']);
    // A merged-in unrelated history adds roots; the oldest is listed last.
    root = stdout.trim().split('\n').pop();
  } catch {
    return null;
  }
  if (!root) return null;
  const object = `${root}:${path}`;
  let size;
  try {
    const { stdout } = await git(repoDir, ['cat-file', '-s', object]);
    size = parseInt(stdout, 10);
  } catch {
    return { missing: true };
  }
  if (size > MAX_FILE_BYTES) return { tooBig: true };
  const { stdout: buf } = await git(repoDir, ['cat-file', 'blob', object], { encoding: 'buffer', maxBuffer: MAX_FILE_BYTES + 1 });
  if (buf.subarray(0, 8000).includes(0)) return { binary: true };
  return { content: buf.toString('utf8') };
}
