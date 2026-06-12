import { StatsView } from './view.js';

class StatsController {
  constructor() {
    this._view = new StatsView();
    this._init();
  }

  async _init() {
    let user;
    try {
      const res = await fetch('/api/me');
      if (!res.ok) { location.href = '/'; return; }
      user = await res.json();
    } catch {
      location.href = '/';
      return;
    }

    if (!user.isAdmin) {
      location.href = '/poll/live/';
      return;
    }

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ')
      || user.github_name
      || user.github_username;
    this._view.setUsername(name);

    this._view.onQuery(filters => this._runQuery(filters));
  }

  async _runQuery(filters) {
    this._view.setLoading(true);
    try {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined) params.set(k, v);
      }
      const url = '/api/poll/stats' + (params.toString() ? '?' + params : '');
      const res = await fetch(url);
      if (!res.ok) {
        this._view.showError(`Request failed (${res.status})`);
        return;
      }
      const { stats } = await res.json();
      this._view.showResults(stats, filters);
    } catch {
      this._view.showError('Network error — check server is running.');
    } finally {
      this._view.setLoading(false);
    }
  }
}

new StatsController();
