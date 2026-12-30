// Validates a PUT /api/assignments/:id/settings body. Returns { settings }
// holding only the keys the body named, or { error }.
export function parseAssignmentSettings(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'invalid_body' };
  const settings = {};

  if ('workspace_only' in body) {
    if (typeof body.workspace_only !== 'boolean') return { error: 'workspace_only must be true or false' };
    settings.workspace_only = body.workspace_only;
  }
  return { settings };
}
