// Read-only Canvas REST client for the grades page. Uses a teacher's access
// token (CANVAS_TOKEN) against one Canvas instance (CANVAS_URL).

const PER_PAGE = 100;
const MAX_PAGES = 100;

// Canvas paginates with a Link header: <url>; rel="next", ...
export function nextLink(header) {
  if (!header) return null;
  for (const part of header.split(',')) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (m) return m[1];
  }
  return null;
}

export function makeCanvasClient({ baseUrl, token, fetchImpl = fetch }) {
  const origin = new URL(baseUrl).origin;

  async function request(url, { method = 'GET', form = null } = {}) {
    // Never send the token anywhere but the configured Canvas.
    if (new URL(url).origin !== origin) throw new Error(`Canvas pagination left ${origin}`);
    const res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(form ? { body: new URLSearchParams(form).toString() } : {}),
    });
    if (!res.ok) {
      const path = new URL(url).pathname;
      if (res.status === 401) throw new Error('Canvas rejected the token (401). Check CANVAS_TOKEN.');
      if (res.status === 403) throw new Error(`Canvas denied access to ${path} (403). The token's owner must be a teacher in the course.`);
      if (res.status === 404) throw new Error(`Canvas couldn't find ${path} (404). Check the Canvas course id.`);
      throw new Error(`Canvas ${res.status} on ${path}`);
    }
    return res;
  }

  async function getAll(path, params = []) {
    const qs = new URLSearchParams([...params, ['per_page', String(PER_PAGE)]]);
    let url = `${origin}/api/v1${path}?${qs}`;
    const items = [];
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const res = await request(url);
      items.push(...await res.json());
      url = nextLink(res.headers.get('link'));
    }
    return items;
  }

  async function getCourse(courseId) {
    const res = await request(`${origin}/api/v1/courses/${encodeURIComponent(courseId)}`);
    return res.json();
  }

  // Each group carries group_weight, rules and its assignments.
  function listAssignmentGroups(courseId) {
    return getAll(`/courses/${encodeURIComponent(courseId)}/assignment_groups`, [['include[]', 'assignments']]);
  }

  // Active students with Canvas's own current score in grades.current_score.
  function listStudentEnrollments(courseId) {
    return getAll(`/courses/${encodeURIComponent(courseId)}/enrollments`, [
      ['type[]', 'StudentEnrollment'],
      ['state[]', 'active'],
    ]);
  }

  // One entry per student: { user_id, submissions: [...] }.
  function listSubmissionsByStudent(courseId) {
    return getAll(`/courses/${encodeURIComponent(courseId)}/students/submissions`, [
      ['student_ids[]', 'all'],
      ['grouped', 'true'],
    ]);
  }

  // Teacher-only gradebook columns, hidden ones included.
  function listCustomColumns(courseId) {
    return getAll(`/courses/${encodeURIComponent(courseId)}/custom_gradebook_columns`, [['include_hidden', 'true']]);
  }

  // [{ user_id, content }], only for students with an entry.
  function listCustomColumnData(courseId, columnId) {
    return getAll(`/courses/${encodeURIComponent(courseId)}/custom_gradebook_columns/${encodeURIComponent(columnId)}/data`, [['include_hidden', 'true']]);
  }

  async function createCustomColumn(courseId, title) {
    const res = await request(`${origin}/api/v1/courses/${encodeURIComponent(courseId)}/custom_gradebook_columns`, {
      method: 'POST',
      form: { 'column[title]': title },
    });
    return res.json();
  }

  return { getCourse, listAssignmentGroups, listStudentEnrollments, listSubmissionsByStudent, listCustomColumns, listCustomColumnData, createCustomColumn };
}
