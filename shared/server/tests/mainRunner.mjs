import { readdirSync, readFileSync } from 'fs';
import { cp, mkdir, rm } from 'fs/promises';
import { join, dirname, relative, sep } from 'path';
import { tmpdir } from 'os';
import { randomBytes } from 'crypto';
import { dockerRun, shWithArgs } from '../dockerSandbox.mjs';
import {
  MAVEN_IMAGE, defaultM2Dir, findPomRoots, isIgnoredMavenEntry, mavenDockerFlags, explainMavenOutput,
} from './testRunner.mjs';

const RUN_TIMEOUT_MS = 90 * 1000;
const MAX_ARGS = 20;
const MAX_ARG_LENGTH = 1000;
const MAX_STDIN_BYTES = 64 * 1024;

const MAIN_RE = /\b(?:public\s+static|static\s+public|static)\s+(?:final\s+)?void\s+main\s*\(\s*(?:final\s+)?String\s*(?:\[\s*\]|\.\.\.)/;
const PACKAGE_RE = /^\s*package\s+([\w.]+)\s*;/m;
// Printed on stderr by the sandbox script when Maven can't compile the project.
const COMPILE_FAILED = '__hw_compile_failed__';

const toPosix = p => p.split(sep).join('/');

// Classes under each Maven project's src/main/java that declare a
// `static void main(String[])`. `path` is repo-relative (forward slashes) and
// is what callers pass back to runMavenMain; `className` is fully qualified.
export function findMainClasses(repoDir) {
  const mains = [];
  for (const pomPath of findPomRoots(repoDir)) {
    const projectDir = dirname(pomPath);
    const srcDir = join(projectDir, 'src', 'main', 'java');
    for (const file of javaFiles(srcDir)) {
      let content;
      try { content = readFileSync(file, 'utf8'); } catch { continue; }
      if (!MAIN_RE.test(content)) continue;
      const simple = file.slice(file.lastIndexOf(sep) + 1, -'.java'.length);
      const pkg = content.match(PACKAGE_RE)?.[1];
      mains.push({
        path: toPosix(relative(repoDir, file)),
        className: pkg ? `${pkg}.${simple}` : simple,
        projectDir: toPosix(relative(repoDir, projectDir)),
      });
    }
  }
  return mains.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function javaFiles(dir, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) javaFiles(p, out);
    else if (e.isFile() && e.name.endsWith('.java')) out.push(p);
  }
  return out;
}

// Returns an error message for bad run input, or null.
export function checkRunInput({ args = [], stdin = '' } = {}) {
  if (!Array.isArray(args) || args.some(a => typeof a !== 'string')) return 'args must be a list of strings';
  if (args.length > MAX_ARGS) return `At most ${MAX_ARGS} arguments`;
  if (args.some(a => a.length > MAX_ARG_LENGTH)) return `Each argument must be at most ${MAX_ARG_LENGTH} characters`;
  if (typeof stdin !== 'string') return 'stdin must be a string';
  if (Buffer.byteLength(stdin) > MAX_STDIN_BYTES) return 'stdin must be at most 64 KB';
  return null;
}

// Compiles the Maven project holding `path` (offline, against the read-only
// cache) and runs its main class, all inside the no-network sandbox, on a
// scratch copy of the project. `path` must be one findMainClasses returns.
// Result: { stdout, stderr, output, exitCode, compileFailed, className }.
export async function runMavenMain(repoDir, { path, args = [], stdin = '', m2Dir = defaultM2Dir() } = {}) {
  const main = findMainClasses(repoDir).find(m => m.path === path);
  if (!main) return failure(`${path} has no main method to run`);
  const inputError = checkRunInput({ args, stdin });
  if (inputError) return failure(inputError);

  const scratchDir = join(tmpdir(), `hw_run_${Date.now()}_${randomBytes(4).toString('hex')}`);
  try {
    await mkdir(scratchDir, { recursive: true });
    await cp(join(repoDir, main.projectDir), scratchDir, {
      recursive: true,
      filter: src => !isIgnoredMavenEntry(src.split(sep).pop()),
    });

    // Maven's own output is kept out of the program's streams unless the
    // build fails. The class name rides in as $1, never inside the script.
    const script =
      'cls="$1"; shift; ' +
      'mvn -o -B -q -Dmaven.repo.local=/m2 -Dstyle.color=never compile > /tmp/mvn.log 2>&1 ' +
      `|| { cat /tmp/mvn.log >&2; echo ${COMPILE_FAILED} >&2; exit 1; }; ` +
      // Unset so the JVM doesn't announce "Picked up JAVA_TOOL_OPTIONS" on the program's stderr.
      'unset JAVA_TOOL_OPTIONS; ' +
      'exec java -Xmx256m -Djava.io.tmpdir=/tmp -cp target/classes "$cls" "$@"';
    const result = await dockerRun(
      MAVEN_IMAGE,
      scratchDir,
      shWithArgs(script, [main.className, ...args]).slice(1), // sh is the entrypoint
      RUN_TIMEOUT_MS,
      '1g',
      runDockerFlags(m2Dir),
      stdin,
    );

    const compileFailed = result.exitCode !== 0 && result.stderr.endsWith(COMPILE_FAILED);
    if (!compileFailed) return { ...result, compileFailed, className: main.className };
    const log = compileLog(result.stderr.slice(0, -COMPILE_FAILED.length));
    const stderr = explainMavenOutput(log) ?? log;
    return { ...result, output: stderr, stdout: '', stderr, compileFailed, className: main.className };
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}

// Maven's failure log without JVM chatter, ending before its generic
// "re-run with -e" advice.
export function compileLog(log) {
  const lines = log.split('\n').filter(l =>
    !/^Picked up JAVA_TOOL_OPTIONS|jansi|^java\.lang\.UnsatisfiedLinkError/.test(l));
  const end = lines.findIndex(l => /^\[ERROR\] -> \[Help/.test(l));
  return (end >= 0 ? lines.slice(0, end) : lines).join('\n').trim();
}

// The test sandbox's flags, with a shell entrypoint so one container can
// compile and then run the program.
function runDockerFlags(m2Dir) {
  const flags = mavenDockerFlags(m2Dir);
  const i = flags.indexOf('--entrypoint');
  if (i >= 0) flags.splice(i, 2);
  return ['--entrypoint', 'sh', ...flags];
}

function failure(message) {
  return { output: message, stdout: '', stderr: message, exitCode: 1, compileFailed: false, className: null, inputError: true };
}
