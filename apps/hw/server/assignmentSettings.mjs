// A week: longer than any exam, short enough to catch a typo.
export const MAX_TIME_LIMIT_MINUTES = 7 * 24 * 60;

// Validates a PUT /api/assignments/:id/settings body against the assignment's
// current row. Returns { settings } holding only the keys the body named,
// normalized (dates as ISO UTC, empty as null), or { error }.
export function parseAssignmentSettings(body, existing) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'invalid_body' };
  const settings = {};

  if ('workspace_only' in body) {
    if (typeof body.workspace_only !== 'boolean') return { error: 'workspace_only must be true or false' };
    settings.workspace_only = body.workspace_only;
  }

  for (const key of ['opens_at', 'closes_at']) {
    if (!(key in body)) continue;
    const value = body[key];
    if (value === null || value === '') {
      settings[key] = null;
      continue;
    }
    const ms = typeof value === 'string' ? Date.parse(value) : NaN;
    if (!Number.isFinite(ms)) return { error: `${key} must be a date and time` };
    settings[key] = new Date(ms).toISOString();
  }

  if ('time_limit_minutes' in body) {
    const value = body.time_limit_minutes;
    if (value === null || value === '') {
      settings.time_limit_minutes = null;
    } else if (!Number.isInteger(value) || value < 1 || value > MAX_TIME_LIMIT_MINUTES) {
      return { error: `time_limit_minutes must be a whole number from 1 to ${MAX_TIME_LIMIT_MINUTES}` };
    } else {
      settings.time_limit_minutes = value;
    }
  }

  const merged = { ...existing, ...settings };
  if (merged.time_limit_minutes) {
    if (!merged.opens_at || !merged.closes_at) return { error: 'a timed assignment needs an open and a close time' };
  } else if (merged.opens_at || merged.closes_at) {
    return { error: 'open and close times need a time limit' };
  }
  if (merged.opens_at && merged.closes_at && Date.parse(merged.opens_at) >= Date.parse(merged.closes_at)) {
    return { error: 'the close time must be after the open time' };
  }
  return { settings };
}
