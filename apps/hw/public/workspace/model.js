export class WorkspaceModel {
  // user: another student's login, for admins viewing their workspace.
  constructor(assignmentId, user = null) {
    this._base = `/api/assignments/${assignmentId}/workspace`;
    this._user = user;
  }

  async _request(path, { method = 'GET', body } = {}) {
    const url = new URL(`${this._base}${path}`, location.origin);
    if (this._user) url.searchParams.set('user', this._user);
    const res = await fetch(url, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data.error ?? `Request failed (${res.status})`), { status: res.status, data });
    }
    return data;
  }

  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) throw new Error('Failed to load user');
    return res.json();
  }

  getStatus()           { return this._request(''); }
  clone(reset = false)  { return this._request(`/clone${reset ? '?reset=true' : ''}`, { method: 'POST' }); }
  pull()                { return this._request('/pull', { method: 'POST' }); }
  getTree()             { return this._request('/tree'); }
  getFile(path)         { return this._request(`/file?path=${encodeURIComponent(path)}`); }
  saveFile(path, content) { return this._request(`/file?path=${encodeURIComponent(path)}`, { method: 'PUT', body: { content } }); }
  discard(path)         { return this._request(`/discard?path=${encodeURIComponent(path)}`, { method: 'POST' }); }
  getTests()            { return this._request('/tests'); }
  runTests()            { return this._request('/tests/run', { method: 'POST' }); }
  runProgram(path, args, stdin) { return this._request('/run', { method: 'POST', body: { path, args, stdin } }); }
  commit(message)       { return this._request('/commit', { method: 'POST', body: { message } }); }
  getFeedback(refresh = false) { return this._request(`/feedback${refresh ? '?refresh=true' : ''}`); }
  getSolutionFile(path) { return this._request(`/solution-file?path=${encodeURIComponent(path)}`); }
  getCommits()          { return this._request('/commits'); }
  getDiff(base)         { return this._request(`/diff?base=${encodeURIComponent(base)}`); }
  start()               { return this._request('/start', { method: 'POST' }); }
  submit()              { return this._request('/submit', { method: 'POST' }); }
  postActivity(body)    { return this._request('/activity', { method: 'POST', body }); }
  // For navigator.sendBeacon when the page goes away.
  activityUrl()         { return `${this._base}/activity`; }
  getBaseFile(base, path) { return this._request(`/base-file?base=${encodeURIComponent(base)}&path=${encodeURIComponent(path)}`); }
}
