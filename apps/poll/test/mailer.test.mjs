import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCsv, sendSessionReport } from '../server/mailer.mjs';

test('buildCsv: header row plus one row per username, sorted, with fraction to 2 dp', () => {
  const csv = buildCsv(new Map([['bob', 2], ['alice', 3]]), 3);
  assert.equal(csv, 'github_username,questions_answered,fraction_answered\nalice,3,1.00\nbob,2,0.67\n');
});

test('buildCsv: empty counts produces header-only CSV', () => {
  assert.equal(buildCsv(new Map(), 0), 'github_username,questions_answered,fraction_answered\n');
});

test('sendSessionReport: throws without an API key', async () => {
  const session = { code: 'ABC123', started_at: '2026-01-01T00:00:00.000Z' };
  await assert.rejects(
    sendSessionReport({ session, counts: new Map(), to: 'test@example.com', apiKey: undefined }),
    /RESEND_API_KEY/
  );
});

test('sendSessionReport: posts a base64 CSV attachment to the Resend API', async () => {
  let request = null;
  const fetchImpl = async (url, opts) => {
    request = { url, opts };
    return { ok: true };
  };
  const session = { code: 'ABC123', started_at: '2026-01-01T00:00:00.000Z' };
  await sendSessionReport({
    session, counts: new Map([['alice', 2]]), totalQuestions: 3, to: 'test@example.com',
    apiKey: 'test-key', from: 'reports@example.com', fetchImpl,
  });

  assert.equal(request.url, 'https://api.resend.com/emails');
  assert.equal(request.opts.headers.Authorization, 'Bearer test-key');
  const body = JSON.parse(request.opts.body);
  assert.equal(body.from, 'reports@example.com');
  assert.equal(body.to, 'test@example.com');
  assert.match(body.subject, /ABC123/);
  assert.match(body.text, /Total questions: 3/);
  assert.equal(body.attachments.length, 1);
  assert.equal(
    Buffer.from(body.attachments[0].content, 'base64').toString('utf8'),
    'github_username,questions_answered,fraction_answered\nalice,2,0.67\n'
  );
});

test('sendSessionReport: total questions is never below a student\'s answered count', async () => {
  let body = null;
  const fetchImpl = async (url, opts) => { body = JSON.parse(opts.body); return { ok: true }; };
  const session = { code: 'ABC123', started_at: '2026-01-01T00:00:00.000Z' };
  await sendSessionReport({
    session, counts: new Map([['alice', 2]]), totalQuestions: 0, to: 'test@example.com',
    apiKey: 'test-key', fetchImpl,
  });
  assert.match(body.text, /Total questions: 2/);
  assert.equal(
    Buffer.from(body.attachments[0].content, 'base64').toString('utf8'),
    'github_username,questions_answered,fraction_answered\nalice,2,1.00\n'
  );
});

test('sendSessionReport: throws with the response body when the API call fails', async () => {
  const fetchImpl = async () => ({ ok: false, status: 422, text: async () => 'invalid from address' });
  const session = { code: 'ABC123', started_at: '2026-01-01T00:00:00.000Z' };
  await assert.rejects(
    sendSessionReport({ session, counts: new Map(), to: 'test@example.com', apiKey: 'test-key', fetchImpl }),
    /422.*invalid from address/s
  );
});
