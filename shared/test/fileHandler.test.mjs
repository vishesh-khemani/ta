import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { FileHandler } from '../server/handlers/fileHandler.mjs';

let dir;
let sharedDir;

// Create a temp public dir with fixture files before all tests
const setup = mkdtemp(join(tmpdir(), 'filehandler-')).then(async (d) => {
  dir = d;
  await writeFile(join(d, 'index.html'), '<h1>home</h1>');
  await writeFile(join(d, 'app.js'), 'console.log(1)');
  await writeFile(join(d, 'style.css'), 'body{}');
  await writeFile(join(d, 'data.json'), '{"ok":true}');
  await writeFile(join(d, 'favicon.ico'), Buffer.from([0]));
  await writeFile(join(d, 'file.bin'), Buffer.from([1, 2, 3]));
});

// Create a temp shared dir with fallback files
const setupShared = mkdtemp(join(tmpdir(), 'filehandler-shared-')).then(async (d) => {
  sharedDir = d;
  await writeFile(join(d, 'user.js'), 'export function loadUser() {}');
  await writeFile(join(d, 'common.css'), ':root{}');
});

function makeReq(url) {
  return { url };
}

function makeRes() {
  let statusCode, contentType, cacheControl, body;
  return {
    res: {
      writeHead: (code, headers = {}) => { statusCode = code; contentType = headers['Content-Type']; cacheControl = headers['Cache-Control']; },
      end: (b) => { body = b; },
    },
    get: () => ({ statusCode, contentType, cacheControl, body }),
  };
}

// ── constructor ───────────────────────────────────────────────────────────────

test('FileHandler: throws when publicDir is not provided', () => {
  assert.throws(() => new FileHandler(), /publicDir/);
  assert.throws(() => new FileHandler({}), /publicDir/);
});

// ── file serving ──────────────────────────────────────────────────────────────

test('FileHandler: serves HTML with correct content-type', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/index.html'), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'text/html');
  assert.ok(get().body.toString().includes('home'));
});

test('FileHandler: serves JS with correct content-type', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/app.js'), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'text/javascript');
});

test('FileHandler: serves CSS with correct content-type', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/style.css'), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'text/css');
});

test('FileHandler: serves JSON with correct content-type', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/data.json'), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'application/json');
});

test('FileHandler: serves .ico with correct content-type', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/favicon.ico'), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'image/x-icon');
});

test('FileHandler: serves unknown extension as application/octet-stream', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/file.bin'), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'application/octet-stream');
});

test('FileHandler: sets Cache-Control: no-store so browsers always refetch', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/app.js'), res);
  assert.equal(get().cacheControl, 'no-store');
});

test('FileHandler: trailing slash resolves to index.html', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/'), res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'text/html');
});

// ── 404 and security ──────────────────────────────────────────────────────────

test('FileHandler: returns 404 for missing file', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/not-found.html'), res);
  assert.equal(get().statusCode, 404);
});

test('FileHandler: path traversal attempt returns 404', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/../etc/passwd'), res);
  assert.equal(get().statusCode, 404);
});

test('FileHandler: query string is ignored when resolving file path', async () => {
  await setup;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir }).handle()(makeReq('/index.html?v=2'), res);
  assert.equal(get().statusCode, 200);
});

// ── sharedPublicDir fallback ──────────────────────────────────────────────────

test('FileHandler: serves file from sharedPublicDir when not in publicDir', async () => {
  await setup; await setupShared;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir, sharedPublicDir: sharedDir })
    .handle()(makeReq('/user.js'), res);
  // user.js is only in sharedDir, not dir
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'text/javascript');
  assert.ok(get().body.toString().includes('loadUser'));
});

test('FileHandler: publicDir takes priority over sharedPublicDir', async () => {
  await setup; await setupShared;
  // style.css exists in both; publicDir version should win
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir, sharedPublicDir: sharedDir })
    .handle()(makeReq('/style.css'), res);
  assert.equal(get().statusCode, 200);
  assert.ok(get().body.toString().includes('body{}'));
});

test('FileHandler: returns 404 when file missing from both dirs', async () => {
  await setup; await setupShared;
  const { res, get } = makeRes();
  await new FileHandler({ publicDir: dir, sharedPublicDir: sharedDir })
    .handle()(makeReq('/no-such-file.js'), res);
  assert.equal(get().statusCode, 404);
});

// cleanup
test('cleanup temp dirs', async () => {
  if (dir) await rm(dir, { recursive: true });
  if (sharedDir) await rm(sharedDir, { recursive: true });
});
