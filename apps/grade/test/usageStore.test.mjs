import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeUsageStore } from '../server/store/usageStore.mjs';

function tmpFile() {
  return path.join(os.tmpdir(), `usage-test-${Math.random().toString(36).slice(2)}.ndjson`);
}

async function cleanup(filePath) {
  await fs.unlink(filePath).catch(() => {});
}

// logEvent

test('usageStore logEvent: creates file and appends JSON line', async () => {
  const f = tmpFile();
  try {
    const { logEvent } = makeUsageStore(f);
    const event = { username: 'alice', language: 'python', ran_at: '2026-06-01T10:00:00.000Z' };
    await logEvent(event);
    const raw = await fs.readFile(f, 'utf8');
    assert.deepEqual(JSON.parse(raw.trim()), event);
  } finally {
    await cleanup(f);
  }
});

test('usageStore logEvent: creates directory if it does not exist', async () => {
  const dir = path.join(os.tmpdir(), `usage-test-dir-${Math.random().toString(36).slice(2)}`);
  const f   = path.join(dir, 'usage.ndjson');
  try {
    const { logEvent } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-06-01T10:00:00.000Z' });
    const stat = await fs.stat(dir);
    assert.ok(stat.isDirectory());
  } finally {
    await cleanup(f);
    await fs.rmdir(dir).catch(() => {});
  }
});

test('usageStore logEvent: appends multiple events as separate lines', async () => {
  const f = tmpFile();
  try {
    const { logEvent } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-06-01T10:00:00.000Z' });
    await logEvent({ username: 'bob',   language: 'javascript', ran_at: '2026-06-01T11:00:00.000Z' });
    const lines = (await fs.readFile(f, 'utf8')).trim().split('\n');
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[0]).username, 'alice');
    assert.equal(JSON.parse(lines[1]).username, 'bob');
  } finally {
    await cleanup(f);
  }
});

test('usageStore logEvent: mkdir runs only once across multiple calls', async () => {
  const f = tmpFile();
  try {
    const { logEvent } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-06-01T10:00:00.000Z' });
    await logEvent({ username: 'bob',   language: 'python', ran_at: '2026-06-01T10:01:00.000Z' });
    await logEvent({ username: 'carol', language: 'python', ran_at: '2026-06-01T10:02:00.000Z' });
    const lines = (await fs.readFile(f, 'utf8')).trim().split('\n');
    assert.equal(lines.length, 3);
  } finally {
    await cleanup(f);
  }
});

// queryEvents

test('usageStore queryEvents: returns [] when file does not exist', async () => {
  const { queryEvents } = makeUsageStore(tmpFile());
  const result = await queryEvents();
  assert.deepEqual(result, []);
});

test('usageStore queryEvents: returns all events with no filters', async () => {
  const f = tmpFile();
  try {
    const { logEvent, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python',     ran_at: '2026-06-01T10:00:00.000Z' });
    await logEvent({ username: 'bob',   language: 'javascript', ran_at: '2026-06-02T11:00:00.000Z' });
    const result = await queryEvents();
    assert.equal(result.length, 2);
  } finally {
    await cleanup(f);
  }
});

test('usageStore queryEvents: filters by from_date (inclusive)', async () => {
  const f = tmpFile();
  try {
    const { logEvent, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-05-31T23:59:59.000Z' });
    await logEvent({ username: 'bob',   language: 'python', ran_at: '2026-06-01T00:00:00.000Z' });
    await logEvent({ username: 'carol', language: 'python', ran_at: '2026-06-02T10:00:00.000Z' });
    const result = await queryEvents({ from_date: '2026-06-01' });
    assert.equal(result.length, 2);
    assert.ok(result.every(e => e.username !== 'alice'));
  } finally {
    await cleanup(f);
  }
});

test('usageStore queryEvents: filters by to_date (inclusive)', async () => {
  const f = tmpFile();
  try {
    const { logEvent, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-06-01T10:00:00.000Z' });
    await logEvent({ username: 'bob',   language: 'python', ran_at: '2026-06-30T23:59:59.000Z' });
    await logEvent({ username: 'carol', language: 'python', ran_at: '2026-07-01T00:00:00.000Z' });
    const result = await queryEvents({ to_date: '2026-06-30' });
    assert.equal(result.length, 2);
    assert.ok(result.every(e => e.username !== 'carol'));
  } finally {
    await cleanup(f);
  }
});

test('usageStore queryEvents: filters by from_time (inclusive)', async () => {
  const f = tmpFile();
  try {
    const { logEvent, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-06-01T08:59:00.000Z' });
    await logEvent({ username: 'bob',   language: 'python', ran_at: '2026-06-01T09:00:00.000Z' });
    await logEvent({ username: 'carol', language: 'python', ran_at: '2026-06-01T10:00:00.000Z' });
    const result = await queryEvents({ from_time: '09:00' });
    assert.equal(result.length, 2);
    assert.ok(result.every(e => e.username !== 'alice'));
  } finally {
    await cleanup(f);
  }
});

test('usageStore queryEvents: filters by to_time (inclusive)', async () => {
  const f = tmpFile();
  try {
    const { logEvent, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-06-01T16:59:00.000Z' });
    await logEvent({ username: 'bob',   language: 'python', ran_at: '2026-06-01T17:00:00.000Z' });
    await logEvent({ username: 'carol', language: 'python', ran_at: '2026-06-01T17:01:00.000Z' });
    const result = await queryEvents({ to_time: '17:00' });
    assert.equal(result.length, 2);
    assert.ok(result.every(e => e.username !== 'carol'));
  } finally {
    await cleanup(f);
  }
});

test('usageStore queryEvents: combined date range and time window', async () => {
  const f = tmpFile();
  try {
    const { logEvent, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'before-date',  language: 'python', ran_at: '2026-05-31T10:00:00.000Z' });
    await logEvent({ username: 'before-time',  language: 'python', ran_at: '2026-06-15T08:00:00.000Z' });
    await logEvent({ username: 'in-window',    language: 'python', ran_at: '2026-06-15T10:00:00.000Z' });
    await logEvent({ username: 'after-time',   language: 'python', ran_at: '2026-06-15T18:00:00.000Z' });
    await logEvent({ username: 'after-date',   language: 'python', ran_at: '2026-07-01T10:00:00.000Z' });
    const result = await queryEvents({ from_date: '2026-06-01', to_date: '2026-06-30', from_time: '09:00', to_time: '17:00' });
    assert.equal(result.length, 1);
    assert.equal(result[0].username, 'in-window');
  } finally {
    await cleanup(f);
  }
});

// pruneOlderThan

test('usageStore pruneOlderThan: no-ops when file does not exist', async () => {
  const { pruneOlderThan } = makeUsageStore(tmpFile());
  await assert.doesNotReject(() => pruneOlderThan('2026-06-01T00:00:00.000Z'));
});

test('usageStore pruneOlderThan: removes events strictly before cutoff', async () => {
  const f = tmpFile();
  try {
    const { logEvent, pruneOlderThan, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'old',    language: 'python', ran_at: '2026-05-31T23:59:59.000Z' });
    await logEvent({ username: 'cutoff', language: 'python', ran_at: '2026-06-01T00:00:00.000Z' });
    await logEvent({ username: 'new',    language: 'python', ran_at: '2026-06-15T10:00:00.000Z' });
    await pruneOlderThan('2026-06-01T00:00:00.000Z');
    const result = await queryEvents();
    assert.equal(result.length, 2);
    assert.ok(result.every(e => e.username !== 'old'));
  } finally {
    await cleanup(f);
  }
});

test('usageStore pruneOlderThan: keeps all events when none are old enough', async () => {
  const f = tmpFile();
  try {
    const { logEvent, pruneOlderThan, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-06-10T10:00:00.000Z' });
    await logEvent({ username: 'bob',   language: 'python', ran_at: '2026-06-11T10:00:00.000Z' });
    await pruneOlderThan('2026-06-01T00:00:00.000Z');
    const result = await queryEvents();
    assert.equal(result.length, 2);
  } finally {
    await cleanup(f);
  }
});

test('usageStore pruneOlderThan: removes all events when all are old', async () => {
  const f = tmpFile();
  try {
    const { logEvent, pruneOlderThan, queryEvents } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-01-01T10:00:00.000Z' });
    await logEvent({ username: 'bob',   language: 'python', ran_at: '2026-01-02T10:00:00.000Z' });
    await pruneOlderThan('2026-06-01T00:00:00.000Z');
    const result = await queryEvents();
    assert.equal(result.length, 0);
  } finally {
    await cleanup(f);
  }
});

test('usageStore pruneOlderThan: file remains valid NDJSON after prune', async () => {
  const f = tmpFile();
  try {
    const { logEvent, pruneOlderThan } = makeUsageStore(f);
    await logEvent({ username: 'alice', language: 'python', ran_at: '2026-01-01T10:00:00.000Z' });
    await logEvent({ username: 'bob',   language: 'python', ran_at: '2026-06-15T10:00:00.000Z' });
    await pruneOlderThan('2026-06-01T00:00:00.000Z');
    const raw = await fs.readFile(f, 'utf8');
    assert.ok(raw.endsWith('\n'), 'file should end with newline');
    const lines = raw.trim().split('\n');
    assert.equal(lines.length, 1);
    assert.doesNotThrow(() => JSON.parse(lines[0]));
  } finally {
    await cleanup(f);
  }
});
