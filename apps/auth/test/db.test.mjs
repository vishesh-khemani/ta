import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB } from '../server/state/database/db.mjs';

function makeDb() {
  const db = new DB(':memory:');
  db.createTables();
  return db;
}

// ── upsertUser ────────────────────────────────────────────────────────────────

test('upsertUser: inserts on first call and getUser returns correct fields', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice Test', 'https://example.com/avatar.png');
  const user = db.getUser('alice');
  assert.equal(user.id, 'u1');
  assert.equal(user.github_username, 'alice');
  assert.equal(user.github_name, 'Alice Test');
  assert.equal(user.github_avatar_url, 'https://example.com/avatar.png');
  assert.ok(user.created_at > 0);
});

test('upsertUser: updates github_name and github_avatar_url on conflict, preserves original id', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Old Name', 'old-url');
  db.upsertUser('u2', 'alice', 'New Name', 'new-url');
  const user = db.getUser('alice');
  assert.equal(user.id, 'u1');
  assert.equal(user.github_name, 'New Name');
  assert.equal(user.github_avatar_url, 'new-url');
});

test('upsertUser: stores null for github_name and github_avatar_url when not provided', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', null, null);
  const user = db.getUser('alice');
  assert.equal(user.github_name, null);
  assert.equal(user.github_avatar_url, null);
});

// ── getUser ───────────────────────────────────────────────────────────────────

test('getUser: returns null for unknown username', () => {
  const db = makeDb();
  assert.equal(db.getUser('nobody'), null);
});

// ── getUserById ───────────────────────────────────────────────────────────────

test('getUserById: returns user by id', () => {
  const db = makeDb();
  db.upsertUser('u1', 'alice', 'Alice', null);
  const user = db.getUserById('u1');
  assert.equal(user.github_username, 'alice');
});

test('getUserById: returns null for unknown id', () => {
  const db = makeDb();
  assert.equal(db.getUserById('bad-id'), null);
});
