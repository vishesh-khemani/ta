import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RunHandler } from '../server/handlers/api/runHandler.mjs';

function makeRes() {
  let statusCode, body, contentType;
  return {
    res: {
      writeHead: (code, headers) => { statusCode = code; contentType = headers?.['Content-Type']; },
      end: (b) => { body = JSON.parse(b); },
    },
    get: () => ({ statusCode, body, contentType }),
  };
}

function makeReq(body) {
  const str = JSON.stringify(body);
  return { [Symbol.asyncIterator]: async function* () { yield str; } };
}

function makeHandler({ logUsage } = {}) {
  return new RunHandler({ run: async (language, code) => ({ output: `ran ${language}: ${code}`, exitCode: 0 }), logUsage });
}

// ── success ────────────────────────────────────────────────────────────────────

test('runHandler: returns 200 with output and exitCode', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'javascript', code: 'console.log(1)' }), res);
  assert.equal(get().statusCode, 200);
  assert.equal(typeof get().body.output, 'string');
  assert.equal(typeof get().body.exitCode, 'number');
});

test('runHandler: trims whitespace from code before passing to run', async () => {
  let capturedCode;
  const handler = new RunHandler({ run: async (_lang, code) => { capturedCode = code; return { output: '', exitCode: 0 }; } });
  const { res } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: '  print(1)  ' }), res);
  assert.equal(capturedCode, 'print(1)');
});

// ── validation ─────────────────────────────────────────────────────────────────

test('runHandler: missing language returns 400', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ code: 'console.log(1)' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'missing_language_or_code');
});

test('runHandler: missing code returns 400', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'javascript' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'missing_language_or_code');
});

test('runHandler: whitespace-only code returns 400', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'javascript', code: '   ' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'missing_language_or_code');
});

test('runHandler: malformed JSON returns 400 invalid_body', async () => {
  const handler = makeHandler();
  const badReq = { [Symbol.asyncIterator]: async function* () { yield 'not json'; } };
  const { res, get } = makeRes();
  await handler.handle()(badReq, res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_body');
});

// ── concurrency ────────────────────────────────────────────────────────────────

test('runHandler: returns 429 when at MAX_CONCURRENT', async () => {
  const handler = makeHandler();
  handler._inflight = 10;
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'javascript', code: 'x' }), res);
  assert.equal(get().statusCode, 429);
});

// ── body size ──────────────────────────────────────────────────────────────────

test('runHandler: returns 413 for body exceeding 64KB', async () => {
  const handler = makeHandler();
  const bigChunk = 'x'.repeat(65 * 1024);
  const bigReq = { [Symbol.asyncIterator]: async function* () { yield bigChunk; } };
  const { res, get } = makeRes();
  await handler.handle()(bigReq, res);
  assert.equal(get().statusCode, 413);
});

// ── logUsage ───────────────────────────────────────────────────────────────────

test('runHandler: calls logUsage with username, language, and ran_at on success', async () => {
  let logged;
  const handler = makeHandler({ logUsage: async (event) => { logged = event; } });
  const { res } = makeRes();
  const req = makeReq({ language: 'python', code: 'print(1)' });
  req.user = { github_username: 'alice' };
  await handler.handle()(req, res);
  assert.equal(logged.username, 'alice');
  assert.equal(logged.language, 'python');
  assert.match(logged.ran_at, /^\d{4}-\d{2}-\d{2}T/);
});

test('runHandler: does not call logUsage on 400 missing language', async () => {
  let called = false;
  const handler = makeHandler({ logUsage: async () => { called = true; } });
  const { res } = makeRes();
  await handler.handle()(makeReq({ code: 'print(1)' }), res);
  assert.equal(called, false);
});

test('runHandler: does not call logUsage on 429 too many concurrent', async () => {
  let called = false;
  const handler = makeHandler({ logUsage: async () => { called = true; } });
  handler._inflight = 10;
  const { res } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'x' }), res);
  assert.equal(called, false);
});

test('runHandler: does not call logUsage on 413 body too large', async () => {
  let called = false;
  const handler = makeHandler({ logUsage: async () => { called = true; } });
  const bigReq = { [Symbol.asyncIterator]: async function* () { yield 'x'.repeat(65 * 1024); } };
  const { res } = makeRes();
  await handler.handle()(bigReq, res);
  assert.equal(called, false);
});
