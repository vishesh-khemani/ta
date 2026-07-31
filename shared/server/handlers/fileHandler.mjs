import { readFile } from 'fs/promises';
import { resolve, extname } from 'path';

const MIME_TYPES = {
  '.html': 'text/html',
  '.js':   'text/javascript',
  '.css':  'text/css',
  '.json': 'application/json',
  '.ico':  'image/x-icon',
};

export class FileHandler {
  constructor({ publicDir, sharedPublicDir } = {}) {
    if (!publicDir) throw new Error('FileHandler requires publicDir');
    this.publicDir = publicDir;
    this.sharedPublicDir = sharedPublicDir ?? null;
  }

  handle() {
    return (req, res) => this._serve(req, res);
  }

  async _serve(req, res) {
    const filePath = this._getFilePath(req);
    const ext = extname(filePath);
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
    try {
      let content;
      try {
        content = await readFile(filePath);
      } catch {
        if (!this.sharedPublicDir) throw new Error('Not found');
        content = await readFile(this._getSharedFilePath(req));
      }
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      res.end(content);
    } catch {
      this._notFound(res);
    }
  }

  _getFilePath(req) {
    const url = new URL(req.url, 'http://localhost');
    let pathname = url.pathname;
    if (pathname.endsWith('/')) pathname += 'index.html';
    const full = resolve(this.publicDir, pathname.slice(1));
    if (!full.startsWith(this.publicDir)) throw new Error('Forbidden');
    return full;
  }

  _getSharedFilePath(req) {
    const url = new URL(req.url, 'http://localhost');
    let pathname = url.pathname;
    if (pathname.endsWith('/')) pathname += 'index.html';
    const full = resolve(this.sharedPublicDir, pathname.slice(1));
    if (!full.startsWith(this.sharedPublicDir)) throw new Error('Forbidden');
    return full;
  }

  _notFound(res) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}
