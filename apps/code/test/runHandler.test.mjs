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

function makeHandler() {
  return new RunHandler({ run: async (language, code) => ({ output: `ran ${language}: ${code}`, exitCode: 0 }) });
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

test('runHandler: passes args through to run', async () => {
  let capturedArgs;
  const handler = new RunHandler({ run: async (_lang, _code, args) => { capturedArgs = args; return { output: '', exitCode: 0 }; } });
  const { res } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'import sys; print(sys.argv)', args: ['foo', 'bar'] }), res);
  assert.deepEqual(capturedArgs, ['foo', 'bar']);
});

test('runHandler: defaults args to empty array when omitted', async () => {
  let capturedArgs;
  const handler = new RunHandler({ run: async (_lang, _code, args) => { capturedArgs = args; return { output: '', exitCode: 0 }; } });
  const { res } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'print(1)' }), res);
  assert.deepEqual(capturedArgs, []);
});

test('runHandler: non-array args returns 400 invalid_args', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'print(1)', args: 'foo bar' }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_args');
});

test('runHandler: array args with non-string element returns 400 invalid_args', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'print(1)', args: ['ok', 42] }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_args');
});

test('runHandler: passes stdin through to run', async () => {
  let capturedStdin;
  const handler = new RunHandler({ run: async (_lang, _code, _args, stdin) => { capturedStdin = stdin; return { output: '', exitCode: 0 }; } });
  const { res } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'input()', stdin: 'hello\nworld\n' }), res);
  assert.equal(capturedStdin, 'hello\nworld\n');
});

test('runHandler: defaults stdin to empty string when omitted', async () => {
  let capturedStdin;
  const handler = new RunHandler({ run: async (_lang, _code, _args, stdin) => { capturedStdin = stdin; return { output: '', exitCode: 0 }; } });
  const { res } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'print(1)' }), res);
  assert.equal(capturedStdin, '');
});

test('runHandler: non-string stdin returns 400 invalid_stdin', async () => {
  const handler = makeHandler();
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'print(1)', stdin: 42 }), res);
  assert.equal(get().statusCode, 400);
  assert.equal(get().body.error, 'invalid_stdin');
});

test('runHandler: passes files through to run', async () => {
  let capturedFiles;
  const handler = new RunHandler({ run: async (_lang, _code, _args, _stdin, files) => { capturedFiles = files; return { output: '', exitCode: 0 }; } });
  const { res } = makeRes();
  const files = [{ name: 'scores.txt', content: 'ava 4\n' }];
  await handler.handle()(makeReq({ language: 'python', code: 'print(1)', files }), res);
  assert.deepEqual(capturedFiles, files);
});

test('runHandler: defaults files to empty array when omitted', async () => {
  let capturedFiles;
  const handler = new RunHandler({ run: async (_lang, _code, _args, _stdin, files) => { capturedFiles = files; return { output: '', exitCode: 0 }; } });
  const { res } = makeRes();
  await handler.handle()(makeReq({ language: 'python', code: 'print(1)' }), res);
  assert.deepEqual(capturedFiles, []);
});

for (const [label, files] of [
  ['non-array files', { 'scores.txt': 'x' }],
  ['a file with non-string content', [{ name: 'scores.txt', content: 42 }]],
  ['a path in a file name', [{ name: '../escape.txt', content: '' }]],
  ['a dotfile name', [{ name: '.bashrc', content: '' }]],
  ['duplicate file names', [{ name: 'a.txt', content: '' }, { name: 'a.txt', content: '' }]],
  ['more than 10 files', Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.txt`, content: '' }))],
]) {
  test(`runHandler: ${label} returns 400 invalid_files`, async () => {
    const handler = makeHandler();
    const { res, get } = makeRes();
    await handler.handle()(makeReq({ language: 'python', code: 'print(1)', files }), res);
    assert.equal(get().statusCode, 400);
    assert.equal(get().body.error, 'invalid_files');
  });
}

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


// ── sources ───────────────────────────────────────────────────────────────────

test('runHandler: passes sources through to run, defaulting to an empty array', async () => {
  const calls = [];
  const handler = new RunHandler({ run: async (...a) => { calls.push(a[5]); return { output: '', exitCode: 0 }; } });
  const sources = [{ name: 'list.h', content: 'int f();' }];
  await handler.handle()(makeReq({ language: 'cpp', code: 'int main() {}', sources }), makeRes().res);
  await handler.handle()(makeReq({ language: 'cpp', code: 'int main() {}' }), makeRes().res);
  assert.deepEqual(calls, [sources, []]);
});

for (const [label, sources, files] of [
  ['non-array', 'x'],
  ['more than 10', Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.h`, content: '' }))],
  ['a path name', [{ name: '../x.h', content: '' }]],
  ['non-string content', [{ name: 'x.h', content: 1 }]],
  ['duplicate names', [{ name: 'x.h', content: '' }, { name: 'x.h', content: '' }]],
  ['a name shared with files', [{ name: 'x.h', content: '' }], [{ name: 'x.h', content: '' }]],
]) {
  test(`runHandler: sources with ${label} returns 400 invalid_sources`, async () => {
    const { res, get } = makeRes();
    await makeHandler().handle()(makeReq({ language: 'cpp', code: 'int main() {}', sources, files }), res);
    assert.equal(get().statusCode, 400);
    assert.equal(get().body.error, 'invalid_sources');
  });
}

// ── language access ────────────────────────────────────────────────────────────

test('runHandler: non-admins get 403 for a language outside C, C++, Java and Python', async () => {
  let ran = false;
  const handler = new RunHandler({ run: async () => { ran = true; return { output: '', exitCode: 0 }; }, isAdmin: () => false });
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'javascript', code: 'console.log(1)' }), res);
  assert.equal(get().statusCode, 403);
  assert.equal(get().body.error, 'language_not_allowed');
  assert.equal(ran, false);
});

test('runHandler: non-admins may run C, C++, Java and Python', async () => {
  const handler = new RunHandler({ run: async () => ({ output: '', exitCode: 0 }), isAdmin: () => false });
  for (const language of ['c', 'cpp', 'java', 'python']) {
    const { res, get } = makeRes();
    await handler.handle()(makeReq({ language, code: 'x' }), res);
    assert.equal(get().statusCode, 200, language);
  }
});

test('runHandler: admins may run any language', async () => {
  const handler = new RunHandler({ run: async () => ({ output: '', exitCode: 0 }), isAdmin: () => true });
  const { res, get } = makeRes();
  await handler.handle()(makeReq({ language: 'mips', code: 'x' }), res);
  assert.equal(get().statusCode, 200);
});
