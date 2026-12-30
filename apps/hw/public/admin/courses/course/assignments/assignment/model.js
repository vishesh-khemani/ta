export class AssignmentDetailModel {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) throw new Error('Failed to get user');
    return res.json();
  }

  async getAssignment(id) {
    const res = await fetch(`/api/assignments/${id}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load assignment'), { status: res.status });
    }
    return res.json();
  }

  async getAttempts(id) {
    const res = await fetch(`/api/assignments/${id}/attempts`);
    if (!res.ok) throw new Error('Failed to load attempts');
    return res.json();
  }

  async setTimeOverride(id, githubUser, minutes) {
    const url = `/api/assignments/${id}/overrides/${encodeURIComponent(githubUser)}`;
    const res = await fetch(url, minutes === null
      ? { method: 'DELETE' }
      : { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ time_limit_minutes: minutes }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? 'Failed to save the time limit');
    return data;
  }

  async saveSettings(id, settings) {
    const res = await fetch(`/api/assignments/${id}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? 'Failed to save settings');
    return data;
  }

  async getRepoInfo(id, { force = false } = {}) {
    const url = `/api/assignments/${id}/repo-info${force ? '?force=true' : ''}`;
    const res = await fetch(url);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to load repo info');
    }
    return res.json();
  }

  async updateStaleRepos(id) {
    const res = await fetch(`/api/assignments/${id}/update-stale-repos`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to update stale repos');
    }
    return res.json();
  }

  async resendInvites(id) {
    const res = await fetch(`/api/assignments/${id}/resend-invites`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to resend invites');
    }
    return res.json();
  }

  async lockAssignment(id) {
    const res = await fetch(`/api/assignments/${id}/lock`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to lock assignment');
    }
    return res.json();
  }

  async unlockAssignment(id) {
    const res = await fetch(`/api/assignments/${id}/unlock`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to unlock assignment');
    }
    return res.json();
  }

  async openSolution(id) {
    const res = await fetch(`/api/assignments/${id}/open-solution`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to open solution');
    }
    return res.json();
  }

  async closeSolution(id) {
    const res = await fetch(`/api/assignments/${id}/close-solution`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to close solution');
    }
    return res.json();
  }
}
