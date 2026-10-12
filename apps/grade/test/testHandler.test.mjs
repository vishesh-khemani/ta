import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TestHandler } from '../server/handlers/testHandler.mjs';
import { startNdjson } from '../server/ndjson.mjs';

async function withServer(handler, fn) {
  const server = createServer(handler);
  await new Promise(r => server.listen(0, r));
  try {
    return await fn(`http://localhost:${server.address().port}`);
  } finally {
    server.close();
  }
}

function parseNdjson(text) {
  return text.trim().split('\n').map(line => JSON.parse(line));
}

// ── startNdjson ────────────────────────────────────────────────────────────────

test('startNdjson: writes one JSON object per line with an ndjson content type', async () => {
  await withServer((req, res) => {
    const stream = startNdjson(res);
    stream.send({ type: 'start', total: 1 });
    stream.end({ type: 'done' });
  }, async (base) => {
    const res = await fetch(base);
    assert.equal(res.headers.get('content-type'), 'application/x-ndjson');
    assert.deepEqual(parseNdjson(await res.text()), [{ type: 'start', total: 1 }, { type: 'done' }]);
  });
});

test('startNdjson: ignores writes after the stream has ended', async () => {
  await withServer((req, res) => {
    const stream = startNdjson(res);
    stream.end({ type: 'done' });
    stream.send({ type: 'late' });
    stream.end({ type: 'late' });
  }, async (base) => {
    const res = await fetch(base);
    assert.deepEqual(parseNdjson(await res.text()), [{ type: 'done' }]);
  });
});

// ── TestHandler.run ────────────────────────────────────────────────────────────

test('TestHandler.run: streams start, per-repo progress and results, then done', async () => {
  const reposDir = mkdtempSync(join(tmpdir(), 'grade-test-'));
  try {
    // Repos with no pom.xml or CMakeLists.txt fail fast with a run_error.
    for (const repo of ['hw1-alice', 'hw1-bob']) mkdirSync(join(reposDir, '1', '2', repo), { recursive: true });
    const stored = new Map();
    const handler = new TestHandler({
      reposDir,
      cookiePat: /token=([^;]+)/,
      cloneStore: { listCloned: () => [{ repo: 'hw1-alice' }, { repo: 'hw1-bob' }] },
      testStore: {
        recordResult: (c, a, repo, result) => stored.set(repo, { repo, ...result }),
        getResult: (c, a, repo) => stored.get(repo),
      },
    });
    await withServer(handler.run(), async (base) => {
      const res = await fetch(`${base}/api/courses/1/assignments/2/tests/run`, { method: 'POST' });
      const events = parseNdjson(await res.text());
      assert.deepEqual(events.map(e => e.type), ['start', 'progress', 'result', 'progress', 'result', 'done']);
      assert.equal(events[0].total, 2);
      assert.deepEqual(events.filter(e => e.type === 'progress').map(e => [e.index, e.repo]), [[0, 'hw1-alice'], [1, 'hw1-bob']]);
      assert.equal(events[2].result.repo, 'hw1-alice');
      assert.match(events[2].result.run_error, /cannot determine project language/);
      assert.deepEqual(events.at(-1).results.map(r => r.repo), ['hw1-alice', 'hw1-bob']);
    });
  } finally {
    rmSync(reposDir, { recursive: true, force: true });
  }
});
