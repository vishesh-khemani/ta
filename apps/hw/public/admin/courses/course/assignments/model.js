export class AssignmentsModel {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) throw new Error('Failed to get user');
    return res.json();
  }

  async getCourse(id) {
    const res = await fetch(`/api/courses/${id}`);
    if (!res.ok) throw new Error('Failed to get course');
    return res.json();
  }

  async createAssignment(courseId, { template_repo, repo_prefix }) {
    const res = await fetch(`/api/courses/${courseId}/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template_repo: template_repo || null, repo_prefix: repo_prefix || null }),
    });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error ?? 'Failed to create assignment'), { status: res.status });
    return data;
  }

  async transitionAssignment(id, status) {
    const res = await fetch(`/api/assignments/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? 'Failed to update assignment');
    return data;
  }

  async deleteAssignment(id) {
    const res = await fetch(`/api/assignments/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to delete assignment');
    }
  }

  async getRepos(id) {
    const res = await fetch(`/api/courses/${id}/repos`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to get repos');
    }
    return res.json();
  }

  async getAssignments(id) {
    const res = await fetch(`/api/courses/${id}/assignments`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to get assignments');
    }
    return res.json();
  }
}
