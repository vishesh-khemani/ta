import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, MONITORED } from './pm2-health-check.mjs';

function proc(name, status, uptime = 1000) {
  return { name, pm2_env: { status, pm_uptime: uptime } };
}

// ── first check ───────────────────────────────────────────────────────────────

test('check: no notification when process is online on first check', () => {
  const { notifications } = check([proc('auth', 'online')], {});
  assert.deepEqual(notifications, []);
});

test('check: notifies when process is not online on first check', () => {
  const { notifications } = check([proc('auth', 'stopped')], {});
  assert.deepEqual(notifications, ['[auth] is stopped (first check)']);
});

// ── transitions ───────────────────────────────────────────────────────────────

test('check: notifies when process goes from online to stopped', () => {
  const prev = { auth: { status: 'online', uptime: 1000 } };
  const { notifications } = check([proc('auth', 'stopped')], prev);
  assert.deepEqual(notifications, ['[auth] went stopped']);
});

test('check: notifies when process recovers to online', () => {
  const prev = { auth: { status: 'stopped', uptime: 1000 } };
  const { notifications } = check([proc('auth', 'online')], prev);
  assert.deepEqual(notifications, ['[auth] recovered (now online)']);
});

test('check: notifies when process restarts (uptime changes while online)', () => {
  const prev = { auth: { status: 'online', uptime: 1000 } };
  const { notifications } = check([proc('auth', 'online', 2000)], prev);
  assert.equal(notifications.length, 1);
  assert.match(notifications[0], /^\[auth\] restarted at /);
});

test('check: no notification when status and uptime unchanged', () => {
  const prev = { auth: { status: 'online', uptime: 1000 } };
  const { notifications } = check([proc('auth', 'online', 1000)], prev);
  assert.deepEqual(notifications, []);
});

// ── gone processes ────────────────────────────────────────────────────────────

test('check: notifies when monitored process disappears from pm2 list', () => {
  const prev = { auth: { status: 'online', uptime: 1000 } };
  const { notifications } = check([], prev);
  assert.deepEqual(notifications, ['[auth] gone from pm2']);
});

test('check: no notification when already-offline process disappears', () => {
  const prev = { auth: { status: 'stopped', uptime: 1000 } };
  const { notifications } = check([], prev);
  assert.deepEqual(notifications, []);
});

// ── filtering ─────────────────────────────────────────────────────────────────

test('check: ignores processes not in MONITORED set', () => {
  const { notifications, next } = check([proc('webapp', 'stopped')], {});
  assert.deepEqual(notifications, []);
  assert.deepEqual(next, {});
});

test('MONITORED contains expected process names', () => {
  assert.ok(MONITORED.has('auth'));
  assert.ok(MONITORED.has('poll'));
  assert.ok(MONITORED.has('code'));
  assert.ok(MONITORED.has('hw'));
  assert.ok(MONITORED.has('grade'));
  assert.ok(!MONITORED.has('webapp'));
});

// ── state output ──────────────────────────────────────────────────────────────

test('check: next state reflects current status and uptime', () => {
  const { next } = check([proc('auth', 'online', 5000)], {});
  assert.deepEqual(next, { auth: { status: 'online', uptime: 5000 } });
});

test('check: gone process is absent from next state', () => {
  const prev = { auth: { status: 'online', uptime: 1000 }, poll: { status: 'online', uptime: 1000 } };
  const { next } = check([proc('poll', 'online', 1000)], prev);
  assert.ok(!('auth' in next));
  assert.ok('poll' in next);
});
