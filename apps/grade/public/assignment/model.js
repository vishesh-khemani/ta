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

  async runTests(courseId, assignmentId, onEvent) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/tests/run`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Test run failed'), { status: res.status });
    }
    return readNdjson(res, onEvent);
  }

  async getFeedbackPushes(courseId, assignmentId) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/feedback`);
    if (!res.ok) return [];
    const { pushes = [] } = await res.json();
    return pushes;
  }

  async pushFeedback(courseId, assignmentId, repos, includePointsTable = true) {
    const res = await fetch(`/api/courses/${courseId}/assignments/${assignmentId}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repos: repos ?? null, includePointsTable }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Push feedback failed'), { status: res.status });
    }
    return res.json();
  }

  async cloneRepos(courseId, assignmentId, force = false, onEvent) {
    const url = `/api/courses/${courseId}/assignments/${assignmentId}/clone${force ? '?force=true' : ''}`;
    const res = await fetch(url, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error ?? 'Clone failed'), { status: res.status });
    }
    return readNdjson(res, onEvent);
  }

  async getActivitySummary(assignmentId) {
    const res = await fetch(`/api/assignments/${assignmentId}/activity-summary`);
    if (!res.ok) throw new Error(`activity summary ${res.status}`);
    return res.json();
  }
}

// Reads a streamed NDJSON response (start / progress / result events), passing
// each event to onEvent, and resolves with the final `done` event's payload.
async function readNdjson(res, onEvent = () => {}) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (value) buf += value;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (event.type === 'error') throw new Error(event.error);
      if (event.type === 'done') return event;
      onEvent(event);
    }
    if (done) throw new Error('Connection closed before the run finished');
  }

}
