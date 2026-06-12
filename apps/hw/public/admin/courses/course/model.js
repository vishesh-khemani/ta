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

  async getCoursePeople(id) {
    const res = await fetch(`/api/courses/${id}/people`);
    if (!res.ok) throw new Error('Failed to get people');
    return res.json();
  }

  async unlinkClaim(courseId, canvasUserId) {
    const res = await fetch(`/api/courses/${courseId}/claim?canvas_user_id=${encodeURIComponent(canvasUserId)}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to unlink'), { status: res.status });
    }
  }

  async refreshPeople(id) {
    const res = await fetch(`/api/courses/${id}/refresh-people`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to refresh'), { status: res.status });
    }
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

  async updatePerson(id, personId, data) {
    const res = await fetch(`/api/courses/${id}/people/${personId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw Object.assign(new Error(body.error ?? 'Failed to update person'), { status: res.status });
    }
    return res.json();
  }

  async removePerson(id, personId) {
    const res = await fetch(`/api/courses/${id}/people/${personId}`, { method: 'DELETE' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw Object.assign(new Error(body.error ?? 'Failed to remove person'), { status: res.status });
    }
  }
}
