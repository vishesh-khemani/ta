export class AssignmentModel {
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

  async getAssignmentPeople(assignmentId) {
    const res = await fetch(`/api/assignments/${assignmentId}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to load students'), { status: res.status });
    }
    const { people = [] } = await res.json();
    return people;
  }

  async getClonedRepos(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/clone`);
    if (!res.ok) return [];
    const { repos = [] } = await res.json();
    // repos is [{ repo, cloned_at }]
    return repos;
  }

  async getTestResults(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/tests`);
    if (!res.ok) return [];
    const { results = [] } = await res.json();
    return results;
  }

  async getFilePoints(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/file-points`);
    if (!res.ok) return [];
    const { filePoints = [] } = await res.json();
    return filePoints;
  }

  async getScores(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/scores`);
    if (!res.ok) return { scores: [], commentCounts: [], reusedComments: [] };
    const { scores = [], commentCounts = [], reusedComments = [] } = await res.json();
    return { scores, commentCounts, reusedComments };
  }

  async runTests(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/tests/run`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Test run failed'), { status: res.status });
    }
    return res.json();
  }

  async getFeedbackPushes(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/feedback`);
    if (!res.ok) return [];
    const { pushes = [] } = await res.json();
    return pushes;
  }

  async pushFeedback(courseId, assignmentId, repos) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repos: repos ?? null }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Push feedback failed'), { status: res.status });
    }
    return res.json();
  }

  async getCanvasSettings(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/canvas-grades`);
    if (!res.ok) return { canvas_assignment_id: null };
    return res.json();
  }

  async setCanvasAssignmentId(courseId, assignmentId, canvasAssignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/canvas-grades`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ canvas_assignment_id: canvasAssignmentId }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Failed to save Canvas assignment ID'), { status: res.status });
    }
    return res.json();
  }

  async postCanvasScores(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/canvas-grades`, {
      method: 'POST',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Post scores failed'), { status: res.status });
    }
    return res.json();
  }

  async cloneRepos(courseId, assignmentId, force = false) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/clone${force ? '?force=true' : ''}`;
    const res = await fetch(url, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Clone failed'), { status: res.status });
    }
    return res.json();
  }
}
