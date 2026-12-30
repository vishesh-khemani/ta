export class StudentModel {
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

  async getRepoTree(courseId, assignmentId, repo) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/tree`);
    if (res.status === 404) return null;
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load repo'), { status: res.status });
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

  async runTests(courseId, assignmentId, repo) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/tests/run`;
    const res = await fetch(url, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Test run failed'), { status: res.status });
    }
    return res.json();
  }

  async getAllComments(courseId, assignmentId, repo) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/comments`;
    const res = await fetch(url);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load comments'), { status: res.status });
    }
    const { comments = [] } = await res.json();
    return comments;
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

  async deleteComment(courseId, assignmentId, repo, id) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/comments/${id}`;
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to delete comment'), { status: res.status });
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

  async getScores(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/scores`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load scores'), { status: res.status });
    }
    const { scores = [], commentCounts = [] } = await res.json();
    return { scores, commentCounts };
  }

  // extraCredit left undefined keeps the file's current extra-credit flag.
  async setFilePoints(courseId, assignmentId, filePath, totalPoints, extraCredit) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/file-points`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath, totalPoints, extraCredit }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to set file points'), { status: res.status });
    }
    return res.json();
  }

  async getFeedbackStatus(courseId, assignmentId, repo) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/feedback`);
    if (!res.ok) return null;
    const { push } = await res.json();
    return push;
  }

  async pushFeedback(courseId, assignmentId, repo, includePointsTable = true) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repos: [repo], includePointsTable }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Push feedback failed'), { status: res.status });
    }
    return res.json();
  }

  async cloneRepo(courseId, assignmentId, repo, force = false) {
    const qs = force ? '?force=true' : '';
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/repos/${encodeURIComponent(repo)}/clone${qs}`;
    const res = await fetch(url, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Clone failed'), { status: res.status });
    }
    return res.json();
  }

  // Workspace edit activity: { summary, flags, buckets, saves, context }.
  async getActivity(assignmentId, githubUser) {
    const res = await fetch(`/api/assignments/${assignmentId}/activity?user=${encodeURIComponent(githubUser)}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? 'Failed to load activity');
    }
    return res.json();
  }
}
