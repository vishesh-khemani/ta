import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigHandler } from '../server/handlers/api/configHandler.mjs';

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

test('configHandler: returns 200 with application/json', () => {
  const handler = new ConfigHandler({});
  const { res, get } = makeRes();
  handler.handle()({}, res);
  assert.equal(get().statusCode, 200);
  assert.equal(get().contentType, 'application/json');
});

test('configHandler: response body does not contain authUrl', () => {
  const handler = new ConfigHandler({});
  const { res, get } = makeRes();
  handler.handle()({}, res);
  assert.equal(get().body.authUrl, undefined);
});

test('configHandler: reflects canRun true when constructed with canRun: true', () => {
  const handler = new ConfigHandler({ canRun: true });
  const { res, get } = makeRes();
  handler.handle()({}, res);
  assert.equal(get().body.canRun, true);
});

test('configHandler: reflects canRun false when constructed with canRun: false', () => {
  const handler = new ConfigHandler({ canRun: false });
  const { res, get } = makeRes();
  handler.handle()({}, res);
  assert.equal(get().body.canRun, false);
});

test('configHandler: adminUsernames defaults to empty array', () => {
  const handler = new ConfigHandler({});
  const { res, get } = makeRes();
  handler.handle()({}, res);
  assert.deepEqual(get().body.adminUsernames, []);
});

test('configHandler: adminUsernames reflects the set it was constructed with', () => {
  const handler = new ConfigHandler({ adminUsernames: new Set(['alice', 'bob']) });
  const { res, get } = makeRes();
  handler.handle()({}, res);
  assert.deepEqual(get().body.adminUsernames.sort(), ['alice', 'bob']);
});
