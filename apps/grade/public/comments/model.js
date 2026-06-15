export class CommentsModel {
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

  async getAssignment(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load assignments'), { status: res.status });
    }
    const { assignments } = await res.json();
    const assignment = assignments.find(a => String(a.id) === String(assignmentId));
    if (!assignment) throw new Error('Assignment not found');
    return { assignment };
  }

  async getComments(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/comments`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load comments'), { status: res.status });
    }
    const { comments = [] } = await res.json();
    return comments;
  }
}
