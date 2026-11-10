import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

// Runs git without inheriting GIT_* variables (GIT_DIR, GIT_INDEX_FILE,
// GIT_AUTHOR_*…). Inside a git hook, or any parent that sets them, they would
// point workspace commands at the wrong repo or override the student author.
export function runGit(args, opts = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return execFileAsync('git', args, { ...opts, env: { ...env, ...opts.env } });
}
