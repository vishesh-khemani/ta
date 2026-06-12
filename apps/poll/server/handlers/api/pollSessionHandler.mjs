const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateCode() {
  return Array.from({ length: 6 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join('');
}

export class PollSessionHandler {
  constructor({ getSession, startSession, endSession, clearLiveQuestion, adminUsernames = new Set() }) {
    this._get    = getSession;
    this._start  = startSession;
    this._end    = endSession;
    this._clear  = clearLiveQuestion;
    this._admins = adminUsernames;
  }

  handleGet() {
    return (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ session: this._get() }));
    };
  }

  handlePost() {
    return async (req, res) => {
      if (this._admins.size > 0) {
        if (!req.user || !this._admins.has(req.user.github_username)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'forbidden' }));
        }
      }

      let raw = '';
      for await (const chunk of req) raw += chunk;

      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid_body' }));
      }

      if (body.action !== 'start' && body.action !== 'end') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid_action' }));
      }

      this._clear();
      if (body.action === 'start') {
        this._start({ code: generateCode(), started_at: new Date().toISOString() });
      } else {
        this._end();
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ session: this._get() }));
    };
  }
}
