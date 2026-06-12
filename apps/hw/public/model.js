export class Model {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load user'), { status: res.status });
    }
    return res.json();
  }

  async listCourses() {
    const res = await fetch('/api/courses');
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load courses'), { status: res.status });
    }
    return res.json();
  }

  async getClaim(courseId) {
    const res = await fetch(`/api/courses/${courseId}/claim`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load claim'), { status: res.status });
    }
    return res.json();
  }

  async listAssignments(courseId) {
    const res = await fetch(`/api/courses/${courseId}/assignments`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load assignments'), { status: res.status });
    }
    return res.json();
  }

  async acceptAssignment(assignmentId) {
    const res = await fetch(`/api/assignments/${assignmentId}/accept`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data.error ?? 'Failed to accept'), {
        status: res.status,
        failedStep: data.failedStep ?? null,
        completedSteps: data.completedSteps ?? [],
      });
    }
    return data;
  }

  async postClaim(courseId, canvasUserId) {
    const res = await fetch(`/api/courses/${courseId}/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ canvas_user_id: canvasUserId }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to claim'), { status: res.status });
    }
    return res.json();
  }
}
