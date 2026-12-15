const MAX_BODY = 64 * 1024;
const MAX_CONCURRENT = 10;
const MAX_FILES = 10;
const MAX_SOURCES = 10;
// A plain file name in the sandbox's working directory: no paths, no dotfiles.
const FILE_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;

// [{ name, content }] with plain, unique file names, at most `max` entries.
function validNamedFiles(files, max) {
  if (!Array.isArray(files) || files.length > max) return false;
  const names = new Set();
  for (const f of files) {
    if (!f || typeof f.name !== 'string' || typeof f.content !== 'string') return false;
    if (!FILE_NAME_RE.test(f.name) || names.has(f.name)) return false;
    names.add(f.name);
  }
  return true;
}

// The languages everyone may run; admins may run every language.
export const PUBLIC_LANGUAGES = new Set(['c', 'cpp', 'java', 'python']);

export class RunHandler {
  // `isAdmin(req)` says whether the caller may run languages outside
  // PUBLIC_LANGUAGES; without it every caller may.
  constructor({ run, isAdmin = () => true }) {
    this._run = run;
    this._isAdmin = isAdmin;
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

    const { language, code, args, stdin, files, sources } = body;
    if (!language || !code || !code.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'missing_language_or_code' }));
      return;
    }
    if (!PUBLIC_LANGUAGES.has(language) && !this._isAdmin(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'language_not_allowed', output: `${language} isn't available`, exitCode: 1 }));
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
    if (files !== undefined && !validNamedFiles(files, MAX_FILES)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_files' }));
      return;
    }
    // Extra source files compiled with `code`; their names can't repeat a data file's.
    const fileNames = new Set((files ?? []).map(f => f.name));
    if (sources !== undefined && (!validNamedFiles(sources, MAX_SOURCES) || sources.some(s => fileNames.has(s.name)))) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_sources' }));
      return;
    }

    this._inflight++;
    try {
      const result = await this._run(language, code.trim(), args ?? [], stdin ?? '', files ?? [], sources ?? []);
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
