async function jsonOrThrow(res, fallback) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? fallback), { status: res.status });
  return body;
}

export class GradesModel {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) throw new Error('Failed to get user');
    return res.json();
  }

  async getCourse(id) {
    return jsonOrThrow(await fetch(`/api/courses/${id}`), 'Failed to get course');
  }

  async getGrades(id, { refresh = false } = {}) {
    return jsonOrThrow(await fetch(`/api/courses/${id}/grades${refresh ? '?refresh=true' : ''}`), 'Failed to get grades');
  }

  async createGithubColumn(id) {
    return jsonOrThrow(await fetch(`/api/courses/${id}/canvas-github-column`, { method: 'POST' }), 'Failed to create the column');
  }

  async saveSettings(id, settings) {
    return jsonOrThrow(await fetch(`/api/courses/${id}/grade-settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    }), 'Failed to save settings');
  }
}
