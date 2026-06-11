import { createServer } from 'http';

export class HttpServer {
  constructor(router) {
    this.server = createServer((req, res) => router.handle(req, res));
  }

  listen(port) {
    return new Promise(resolve => {
      this.server.listen(port, () => {
        console.log(`Server listening on http://localhost:${port}`);
        resolve();
      });
    });
  }
}
