import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { makeGradeClient } from '../server/gradeClient.mjs';

test('editableFiles calls grade with a short-lived token for the student and caches', async () => {
  const calls = [];
  const fetchImpl = async (url, { headers }) => {
    calls.push({ url, auth: headers.Authorization });
    return { ok: true, json: async () => ({ files: ['src/Q1.java'] }) };
  };
  const client = makeGradeClient({ gradeUrl: 'http://grade', jwtSecret: 's3cret', fetchImpl });
  const user = { sub: 9, github_username: 'alice' };
  assert.deepEqual(await client.editableFiles(user, 3, 7), ['src/Q1.java']);
  assert.deepEqual(await client.editableFiles(user, 3, 7), ['src/Q1.java']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://grade/api/courses/3/assignments/7/editable-files');

  const [h, p, sig] = calls[0].auth.replace('Bearer ', '').split('.');
  assert.equal(sig, createHmac('sha256', 's3cret').update(`${h}.${p}`).digest('base64url'));
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
  assert.equal(payload.github_username, 'alice');
  assert.ok(payload.exp - Date.now() / 1000 <= 60);
});

test('editableFiles throws when grade fails', async () => {
  const client = makeGradeClient({ gradeUrl: 'http://grade', jwtSecret: 's', fetchImpl: async () => ({ ok: false, status: 500 }) });
  await assert.rejects(client.editableFiles({ sub: 1, github_username: 'a' }, 1, 1), /500/);
});
