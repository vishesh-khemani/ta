import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { HwHandler } from '../server/handlers/hwHandler.mjs';

test('hwHandler forwards the path, query string and token to hw', async () => {
  const seen = [];
  const hw = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
  await new Promise(resolve => hw.listen(0, resolve));
  try {
    const handler = new HwHandler({ hwUrl: `http://localhost:${hw.address().port}`, cookiePat: /grade_token=([^;]+)/, access: { isAdmin: () => true } });
    const res = { writeHead(s) { this.status = s; }, end(b) { this.body = b; } };
    await handler.handle()({ url: '/api/assignments/7/activity?user=alice', headers: { cookie: 'grade_token=abc' } }, res);
    assert.equal(res.status, 200);
    assert.deepEqual(seen, [{ url: '/api/assignments/7/activity?user=alice', auth: 'Bearer abc' }]);
  } finally {
    hw.close();
  }
});
