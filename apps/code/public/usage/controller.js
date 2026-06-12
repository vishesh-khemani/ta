import { UsageView } from './view.js';

class UsageController {
  constructor() {
    this._view = new UsageView();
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

    const checkRes = await fetch('/api/usage');
    if (checkRes.status === 403) {
      location.href = '/runner/';
      return;
    }

    const name = user.github_name || user.github_username;
    if (name) this._view.setUsername(name);

    if (checkRes.ok) {
      const { stats } = await checkRes.json();
      this._view.showResults(stats, {});
    }

    this._view.onQuery(filters => this._runQuery(filters));
  }

  async _runQuery(filters) {
    this._view.setLoading(true);
    try {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined) params.set(k, v);
      }
      const url = '/api/usage' + (params.toString() ? '?' + params : '');
      const res = await fetch(url);
      if (!res.ok) {
        this._view.showError(`Request failed (${res.status})`);
        return;
      }
      const { stats } = await res.json();
      this._view.showResults(stats, filters);
    } catch {
      this._view.showError('Network error - check server is running.');
    } finally {
      this._view.setLoading(false);
    }
  }
}

new UsageController();
