import { createHmac } from 'crypto';

// The grade app owns file points; hw's workspace lets students edit only the
// files that carry points. grade serves just the paths to any logged-in user,
// so hw calls it with a short-lived token for the requesting student (both
// apps share JWT_SECRET).
export function makeGradeClient({ gradeUrl, jwtSecret, ttlMs = 30_000, fetchImpl = fetch }) {
  const cache = new Map(); // `${courseId}/${assignmentId}` -> { files, expires }

  function tokenFor(user) {
    const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const header = b64({ alg: 'HS256', typ: 'JWT' });
    const payload = b64({
      sub: user.sub,
      github_username: user.github_username,
      exp: Math.floor(Date.now() / 1000) + 60,
    });
    const sig = createHmac('sha256', jwtSecret).update(`${header}.${payload}`).digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  async function editableFiles(user, courseId, assignmentId) {
    const key = `${courseId}/${assignmentId}`;
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.files;
    const res = await fetchImpl(`${gradeUrl}/api/courses/${courseId}/assignments/${assignmentId}/editable-files`, {
      headers: { Authorization: `Bearer ${tokenFor(user)}` },
    });
    if (!res.ok) throw new Error(`grade editable-files ${res.status}`);
    const { files } = await res.json();
    cache.set(key, { files: files ?? [], expires: Date.now() + ttlMs });
    return files ?? [];
  }

  return { editableFiles };
}
