import { readLogs } from '../../../../../shared/server/accessLog.mjs';

const ALL_APPS = ['auth', 'poll', 'code', 'hw', 'grade'];

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p / 100) - 1)];
}

async function readRawBuckets(logPath, from, to, bucketMs) {
  let entries;
  try {
    entries = await readLogs(logPath);
  } catch {
    return new Map();
  }

  const buckets = new Map();
  for (const e of entries) {
    if (e.ts < from || e.ts > to) continue;
    const key = Math.floor(e.ts / bucketMs) * bucketMs;
    if (!buckets.has(key)) buckets.set(key, { requests: 0, errors: 0, errorsByCode: {}, latencies: [] });
    const b = buckets.get(key);
    b.requests++;
    if (e.status >= 400) {
      b.errors++;
      const code = String(e.status);
      b.errorsByCode[code] = (b.errorsByCode[code] ?? 0) + 1;
    }
    if (e.latencyMs != null) b.latencies.push(e.latencyMs);
  }
  return buckets;
}

function finalizeBuckets(bucketsMap) {
  return [...bucketsMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([ts, b]) => {
      b.latencies.sort((a, c) => a - c);
      return {
        ts,
        requests: b.requests,
        errors: b.errors,
        errorsByCode: b.errorsByCode,
        p50: percentile(b.latencies, 50),
        p95: percentile(b.latencies, 95),
      };
    });
}

export class MetricsHandler {
  constructor({ logPaths, adminUsernames }) {
    this._logPaths = logPaths;
    this._adminUsernames = adminUsernames;
  }

  handle() {
    return async (req, res) => {
      const username = req.user?.github_username;
      if (!username || (this._adminUsernames.size > 0 && !this._adminUsernames.has(username))) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }

      const url = new URL(req.url, 'http://localhost');
      const now = Date.now();
      const from = url.searchParams.has('from') ? Number(url.searchParams.get('from')) : now - 60 * 60 * 1000;
      const to = url.searchParams.has('to') ? Number(url.searchParams.get('to')) : now;
      const bucket = url.searchParams.has('bucket') ? Number(url.searchParams.get('bucket')) : 60;
      const bucketMs = bucket * 1000;

      const appsParam = url.searchParams.get('apps');
      const selectedApps = appsParam
        ? appsParam.split(',').map(s => s.trim()).filter(s => ALL_APPS.includes(s))
        : ALL_APPS;

      // Read raw buckets per app in parallel
      const rawByApp = new Map();
      await Promise.all(
        selectedApps.map(async name => {
          const logPath = this._logPaths[name];
          if (logPath) rawByApp.set(name, await readRawBuckets(logPath, from, to, bucketMs));
        })
      );

      // Build per-app finalized metrics
      const apps = {};
      for (const [name, buckets] of rawByApp) {
        apps[name] = finalizeBuckets(buckets);
      }

      // Build aggregate by merging all raw buckets before computing percentiles
      const aggRaw = new Map();
      for (const appBuckets of rawByApp.values()) {
        for (const [ts, b] of appBuckets) {
          if (!aggRaw.has(ts)) aggRaw.set(ts, { requests: 0, errors: 0, errorsByCode: {}, latencies: [] });
          const agg = aggRaw.get(ts);
          agg.requests += b.requests;
          agg.errors += b.errors;
          for (const [code, count] of Object.entries(b.errorsByCode)) {
            agg.errorsByCode[code] = (agg.errorsByCode[code] ?? 0) + count;
          }
          agg.latencies.push(...b.latencies);
        }
      }
      const aggregate = finalizeBuckets(aggRaw);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ apps, aggregate, from, to, bucket, selectedApps }));
    };
  }
}
