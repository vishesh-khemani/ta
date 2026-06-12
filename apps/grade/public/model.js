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
}
