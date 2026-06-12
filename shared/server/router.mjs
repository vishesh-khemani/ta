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
