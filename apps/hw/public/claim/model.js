export class ClaimModel {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) throw new Error('Failed to get user');
    return res.json();
  }

  async listCourses() {
    const res = await fetch('/api/courses');
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error ?? 'Failed to load courses'), { status: res.status });
    return data;
  }

  async getClaim(courseId) {
    const res = await fetch(`/api/courses/${courseId}/claim`);
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error ?? 'Failed to load claim'), { status: res.status });
    return data;
  }

  async postClaim(courseId, canvasUserId) {
    const res = await fetch(`/api/courses/${courseId}/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ canvas_user_id: canvasUserId }),
    });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error ?? 'Failed to claim'), { status: res.status });
    return data;
  }
}
