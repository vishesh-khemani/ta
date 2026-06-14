export class ManualEngagementHandler {
  constructor({ logEvent, adminUsernames = new Set() }) {
    this._logEvent    = logEvent;
    this._admins      = adminUsernames;
  }

  handle() {
    return async (req, res) => {
      if (this._admins.size > 0 && (!req.user || !this._admins.has(req.user.github_username))) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'forbidden' }));
      }

      let body;
      try {
        body = await new Promise((resolve, reject) => {
          let data = '';
          req.on('data', chunk => data += chunk);
          req.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('invalid json')); } });
          req.on('error', reject);
        });
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid json' }));
      }

      const username = typeof body?.username === 'string' ? body.username.trim() : '';
      if (!username) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'username required' }));
      }

      const now = new Date().toISOString();
      await this._logEvent({
        username,
        session_code:    'manual',
        question_set_at: now,
        question_type:   'in-person',
        submitted_at:    now,
        source:          'manual',
      });

      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };
  }
}
