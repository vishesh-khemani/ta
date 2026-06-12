export class FileViewModel {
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

  async getClonedRepos(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/clone`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load repos'), { status: res.status });
    }
    return res.json();
  }

  async getFileContent(courseId, assignmentId, repo, filePath) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/file?path=${encodeURIComponent(filePath)}`;
    const res = await fetch(url);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load file'), { status: res.status });
    }
    return res.json();
  }

  async getTestResult(courseId, assignmentId, repo) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/tests`;
    const res = await fetch(url);
    if (res.status === 404) return null;
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load test results'), { status: res.status });
    }
    return res.json();
  }

  async getComments(courseId, assignmentId, repo, filePath) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/comments?filePath=${encodeURIComponent(filePath)}`;
    const res = await fetch(url);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load comments'), { status: res.status });
    }
    return res.json();
  }

  async createComment(courseId, assignmentId, repo, { filePath, lineNumber, body, points }) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/comments`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath, lineNumber, body, points }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to create comment'), { status: res.status });
    }
    return res.json();
  }

  async updateComment(courseId, assignmentId, repo, id, { body, points }) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/comments/${id}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body, points }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to update comment'), { status: res.status });
    }
    return res.json();
  }

  async getFilePoints(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/file-points`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load file points'), { status: res.status });
    }
    return res.json();
  }

  async deleteComment(courseId, assignmentId, repo, id) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/comments/${id}`;
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to delete comment'), { status: res.status });
    }
    return res.json();
  }
}
