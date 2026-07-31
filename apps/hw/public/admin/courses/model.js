export class CourseModel {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) throw new Error('Failed to get user');
    return res.json();
  }

  async listCourses() {
    const res = await fetch('/api/courses');
    if (!res.ok) throw new Error('Failed to list courses');
    return res.json();
  }

  async createCourse({ github_org, canvas_course_id, solution_github_user, collaborators }) {
    const res = await fetch('/api/courses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        github_org,
        canvas_course_id: canvas_course_id || null,
        solution_github_user: solution_github_user || null,
        collaborators: collaborators ?? [],
      }),
    });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error ?? 'Failed to create course'), { status: res.status });
    return data;
  }

  async updateCourse({ id, canvas_course_id, solution_github_user, collaborators }) {
    const res = await fetch(`/api/courses/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canvas_course_id,
        solution_github_user: solution_github_user || null,
        collaborators: collaborators ?? [],
      }),
    });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error ?? 'Failed to update course'), { status: res.status });
    return data;
  }

  async deleteCourse(id) {
    const res = await fetch(`/api/courses/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to delete course'), { status: res.status });
    }
  }
}
