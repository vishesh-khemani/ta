import { readFile } from 'fs/promises';
import { resolve, dirname, extname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '../../public');

const MIME_TYPES = {
  '.html': 'text/html',
  '.js':   'text/javascript',
  '.css':  'text/css',
  '.json': 'application/json',
  '.ico':  'image/x-icon',
};

export class FileHandler {
  handle() {
    return (req, res) => this._serve(req, res);
  }

  async _serve(req, res) {
    try {
      const filePath = this._getFilePath(req);
      const ext = extname(filePath);
      const content = await readFile(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(content);
    } catch {
      this._notFound(res);
    }
  }

  _getFilePath(req) {
    const url = new URL(req.url, 'http://localhost');
    let pathname = url.pathname;
    if (pathname.endsWith('/')) pathname += 'index.html';
    const full = resolve(PUBLIC_DIR, pathname.slice(1));
    if (!full.startsWith(PUBLIC_DIR)) throw new Error('Forbidden');
    return full;
  }

  _notFound(res) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}
