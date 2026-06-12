import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpServer } from '../server/httpServer.mjs';
import { Router } from '../server/router.mjs';

test('HttpServer: listen resolves and server is listening', async () => {
  const router = new Router();
  const srv = new HttpServer(router);
  await srv.listen(0);
  assert.ok(srv.server.listening);
  srv.server.close();
});

test('HttpServer: routes requests through the router', async () => {
  const router = new Router();
  router.addRoute('GET', url => url === '/ping', (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('pong');
  });
  const srv = new HttpServer(router);
  await srv.listen(0);
  const { port } = srv.server.address();
  try {
    const resp = await fetch(`http://localhost:${port}/ping`);
    assert.equal(resp.status, 200);
    assert.equal(await resp.text(), 'pong');
  } finally {
    srv.server.close();
  }
});

test('HttpServer: returns 404 for unmatched routes', async () => {
  const router = new Router();
  const srv = new HttpServer(router);
  await srv.listen(0);
  const { port } = srv.server.address();
  try {
    const resp = await fetch(`http://localhost:${port}/nope`);
    assert.equal(resp.status, 404);
  } finally {
    srv.server.close();
  }
});
