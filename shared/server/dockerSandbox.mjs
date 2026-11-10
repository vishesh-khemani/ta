import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';

export function checkDockerAvailable() {
  execFile('docker', ['version'], { timeout: 5000 }, err => {
    if (err) console.error('Docker unavailable — execution will fail:', err.message);
  });
}

export const BASE_FLAGS = [
  '--rm',
  '-i',
  '--network', 'none',
  '--cpus', '0.5',
  '--pids-limit', '64',
  '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--read-only',
  '--tmpfs', '/tmp:rw,nosuid,size=256m',
];

// Value-taking BASE_FLAGS that extraFlags may override (e.g. Maven needs a
// higher --pids-limit, since cgroups count every JVM thread as a pid). The
// base pair is dropped rather than relying on docker's last-flag-wins.
const OVERRIDABLE = new Set(['--cpus', '--pids-limit']);

export function mergeFlags(base, extra) {
  const overridden = new Set(extra.filter(f => OVERRIDABLE.has(f)));
  const merged = [];
  for (let i = 0; i < base.length; i++) {
    if (overridden.has(base[i])) { i++; continue; }
    merged.push(base[i]);
  }
  return [...merged, ...extra];
}

export function dockerRun(image, tmpDir, cmd, timeout, memory = '256m', extraFlags = [], stdin = '') {
  return new Promise(resolve => {
    const name = `sandbox_${randomBytes(8).toString('hex')}`;
    const args = [
      'run',
      '--name', name,
      ...mergeFlags(BASE_FLAGS, extraFlags),
      '--memory', memory,
      '-v', `${tmpDir}:/sandbox:rw`,
      '-w', '/sandbox',
      image,
      ...cmd,
    ];
    // Node's execFile `timeout`/`maxBuffer` enforcement only kills the `docker`
    // CLI client process, not the container — some images (e.g. long-running
    // emulators) don't reliably die from that alone. `docker kill` targets the
    // container directly; the deadline below just decides when to fire it for
    // a hang, and the callback fires it again as a backstop if the client was
    // killed for exceeding maxBuffer before the container itself stopped.
    let timedOut = false;
    const killTimer = setTimeout(() => {
      timedOut = true;
      execFile('docker', ['kill', name], () => {});
    }, timeout);
    const child = execFile('docker', args, { maxBuffer: 100 * 1024 },
      (err, stdout, stderr) => {
        clearTimeout(killTimer);
        const maxBufferHit = err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
        if (timedOut || maxBufferHit) {
          execFile('docker', ['kill', name], () => resolve(finish({ killed: true }, stdout, stderr)));
        } else {
          resolve(finish(err, stdout, stderr));
        }
      });
    // The program may exit without reading stdin (e.g. no Scanner calls),
    // which closes the pipe early and would otherwise raise an EPIPE error.
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
}

// `output` is both streams combined; `stdout`/`stderr` keep them apart for
// callers that show them separately.
export function finish(err, stdout, stderr) {
  const output = ((stdout || '') + (stderr || '')).trim() || '(no output)';
  const exitCode = err ? (err.killed ? 124 : (err.code || 1)) : 0;
  return { output, stdout: (stdout || '').trimEnd(), stderr: (stderr || '').trimEnd(), exitCode };
}

// For `sh -c '<script> "$@"'` invocations, args must ride in as execFile array
// elements (not string-interpolated into the script) to avoid shell injection.
// The '_' placeholder fills $0 so the real args start at $1, matching "$@".
export function shWithArgs(script, args) {
  return ['sh', '-c', script, '_', ...args];
}
