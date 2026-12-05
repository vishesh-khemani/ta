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

  async handle(req, res) {
    const pathname = new URL(req.url, 'http://localhost').pathname;

    // Uptime monitors probe this. It answers before the globals so the auth
    // middleware doesn't redirect it and the access log doesn't fill with probes.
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
