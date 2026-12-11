export class CourseDetailModel {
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

  async getOrgPolicy(id) {
    const res = await fetch(`/api/courses/${id}/org-policy`);
    if (!res.ok) throw new Error('Failed to get org policy');
    return res.json();
  }

  async getCoursePeople(id) {
    const res = await fetch(`/api/courses/${id}/people`);
    if (!res.ok) throw new Error('Failed to get people');
    return res.json();
  }

  async addPerson(id, data) {
    const res = await fetch(`/api/courses/${id}/people`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw Object.assign(new Error(body.error ?? 'Failed to add person'), { status: res.status });
    }
    return res.json();
  }

  // people: [{ github_user, role }] -> { results }
  async bulkAddPeople(id, people) {
    const res = await fetch(`/api/courses/${id}/people/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ people }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.error ?? 'Failed to add people'), { status: res.status });
    return body;
  }

  async removePerson(id, personId) {
    const res = await fetch(`/api/courses/${id}/people/${personId}`, { method: 'DELETE' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw Object.assign(new Error(body.error ?? 'Failed to remove person'), { status: res.status });
    }
  }
}
