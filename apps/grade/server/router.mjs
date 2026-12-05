export class Router {
  constructor() {
    this.globals = [];
    this.routes = [];
  }

  addGlobal(handler) {
    this.globals.push(handler);
  }

  // methods: 'GET' or 'GET|POST|DELETE' etc.
  addRoute(methods, urlPredicate, handler) {
    const methodSet = new Set(methods.split('|'));
    this.routes.push({ methodSet, urlPredicate, handler });
  }

  // Never let a handler error escape: it would be an unhandled rejection in the
  // http request callback and take down the whole process.
  async handle(req, res) {
    try {
      await this._dispatch(req, res);
    } catch (err) {
      console.error(`${req.method} ${req.url} failed:`, err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error' }));
      } else {
        res.end();
      }
    }
  }

  async _dispatch(req, res) {
    const pathname = new URL(req.url, 'http://localhost').pathname;

    // Uptime monitors probe this (same as shared/server/router.mjs). It answers
    // before the globals so the auth middleware doesn't redirect it.
    if (pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('ok');
      return;
    }

    for (const global of this.globals) {
      const stop = await global(req, res);
      if (stop) return;
    }

    for (const route of this.routes) {
      if (route.methodSet.has(req.method) && route.urlPredicate(pathname)) {
        await route.handler(req, res);
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }
}
