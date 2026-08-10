import { mkdirSync, appendFileSync, statSync, renameSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';


function rotate(logPath, maxRotations) {
  try {
    const size = statSync(logPath).size;
    if (size === 0) return;
    for (let i = maxRotations; i >= 1; i--) {
      const from = i === 1 ? logPath : `${logPath}.${i - 1}`;
      const to = `${logPath}.${i}`;
      try { renameSync(from, to); } catch { /* ENOENT fine */ }
    }
  } catch { /* ENOENT fine */ }
}


export async function readLogs(logPath, maxRotations = 5) {
  return readEntries(logPath, maxRotations);
}

async function readEntries(logPath, maxRotations) {
  const files = [];
  for (let i = maxRotations; i >= 1; i--) files.push(`${logPath}.${i}`);
  files.push(logPath);
  const entries = [];
  for (const f of files) {
    try {
      const text = await readFile(f, 'utf8');
      for (const line of text.split('\n')) {
        if (!line) continue;
        try { entries.push(JSON.parse(line)); } catch { /* skip malformed */ }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('access log read error:', f, err);
    }
  }
  return entries;
}

// Records only aggregate, non-identifying request metrics (timestamp, status, latency) —
// used by apps/dash to compute request/error/latency metrics. No username, IP, or path.
export function makeAccessLog({ logPath, maxSizeBytes = 10 * 1024 * 1024, maxRotations = 5 }) {
  mkdirSync(dirname(logPath), { recursive: true });

  const middleware = (req, res) => {
    const start = Date.now();
    res.on('finish', () => {
      const latencyMs = Date.now() - start;
      const entry = { ts: Date.now(), status: res.statusCode, latencyMs };
      try {
        appendFileSync(logPath, JSON.stringify(entry) + '\n');
        if (statSync(logPath).size >= maxSizeBytes) rotate(logPath, maxRotations);
      } catch (err) {
        console.error('access log write error:', err);
      }
    });
  };

  return { middleware };
}
