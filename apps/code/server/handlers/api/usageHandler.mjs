export class UsageHandler {
  constructor({ queryEvents, adminUsernames = new Set() }) {
    this._queryEvents = queryEvents;
    this._admins      = adminUsernames;
  }

  handle() {
    return async (req, res) => {
      if (this._admins.size > 0) {
        if (!req.user || !this._admins.has(req.user.github_username)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'forbidden' }));
        }
      }

      const url       = new URL(req.url, 'http://localhost');
      const from_date = url.searchParams.get('from_date') ?? undefined;
      const to_date   = url.searchParams.get('to_date')   ?? undefined;
      const from_time = url.searchParams.get('from_time') ?? undefined;
      const to_time   = url.searchParams.get('to_time')   ?? undefined;

      const events = await this._queryEvents({ from_date, to_date, from_time, to_time });

      const counts = new Map();
      for (const e of events) {
        if (!counts.has(e.username)) counts.set(e.username, { runs: 0, byLanguage: {} });
        const entry = counts.get(e.username);
        entry.runs++;
        if (e.language) entry.byLanguage[e.language] = (entry.byLanguage[e.language] ?? 0) + 1;
      }

      const stats = Array.from(counts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([username, { runs, byLanguage }]) => ({ username, runs, byLanguage }));

      const body = { stats };
      if (from_date !== undefined) body.from_date = from_date;
      if (to_date   !== undefined) body.to_date   = to_date;
      if (from_time !== undefined) body.from_time = from_time;
      if (to_time   !== undefined) body.to_time   = to_time;

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
  }
}
