export function makeCanvasClient({ apiUrl, apiToken }) {
  const headers = { Authorization: `Bearer ${apiToken}` };

  async function getCourseName(canvasCourseId) {
    const res = await fetch(`${apiUrl}/api/v1/courses/${canvasCourseId}`, { headers });
    if (!res.ok) throw new Error(`Canvas API ${res.status} for course ${canvasCourseId}`);
    const { name } = await res.json();
    return name;
  }

  async function getCourseUsers(canvasCourseId) {
    const users = [];
    let url = `${apiUrl}/api/v1/courses/${canvasCourseId}/users?per_page=100&include[]=email&include[]=enrollments`;
    while (url) {
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`Canvas API ${res.status} for course users ${canvasCourseId}`);
      const page = await res.json();
      users.push(...page);
      const link = res.headers.get('link') ?? '';
      url = link.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
    }
    return users;
  }

  return { getCourseName, getCourseUsers };
}
