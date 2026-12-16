async function jsonOrThrow(res, fallback) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? fallback), { status: res.status });
  return body;
}

export class MyGradesModel {
  async getMe() {
    return jsonOrThrow(await fetch('/api/me'), 'Failed to load user');
  }

  // `asUser` only works for admins: it previews a student's page.
  async getMyGrades(courseId, asUser = null) {
    const q = asUser ? `?user=${encodeURIComponent(asUser)}` : '';
    return jsonOrThrow(await fetch(`/api/courses/${encodeURIComponent(courseId)}/my-grades${q}`), 'Failed to load grades');
  }
}
