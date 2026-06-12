export class CourseModel {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load user'), { status: res.status });
    }
    return res.json();
  }

  async getCourse(courseId) {
    const res = await fetch(`/api/courses/${courseId}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load course'), { status: res.status });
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
}
