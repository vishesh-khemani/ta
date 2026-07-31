const MAX_BODY = 64 * 1024;
const MAX_CONCURRENT = 10;

export class RunHandler {
  constructor({ run }) {
    this._run = run;
    this._inflight = 0;
  }

  handle() {
    return (req, res) => this._handle(req, res);
  }

  async _handle(req, res) {
    if (this._inflight >= MAX_CONCURRENT) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ output: 'Too many concurrent executions', exitCode: 1 }));
      return;
    }

    let raw = '', size = 0, tooLarge = false;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) { tooLarge = true; break; }
      raw += chunk;
    }
    if (tooLarge) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ output: 'Request too large', exitCode: 1 }));
      return;
    }

    let body;
    try { body = JSON.parse(raw); }
    catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_body' }));
      return;
    }

    const { language, code, args, stdin } = body;
    if (!language || !code || !code.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'missing_language_or_code' }));
      return;
    }
    if (args !== undefined && (!Array.isArray(args) || !args.every(a => typeof a === 'string'))) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_args' }));
      return;
    }
    if (stdin !== undefined && typeof stdin !== 'string') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_stdin' }));
      return;
    }

    this._inflight++;
    try {
      const result = await this._run(language, code.trim(), args ?? [], stdin ?? '');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ output: 'Internal error', exitCode: 1 }));
    } finally {
      this._inflight--;
    }
  }
}
