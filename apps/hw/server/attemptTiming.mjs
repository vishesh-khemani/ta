// Timed assignments: an open/close window and a time limit. A student's clock
// starts when they press Start and runs for their limit (a per-student
// override, e.g. 1.5x for an accommodation, or the assignment's), ending at the
// close at the latest. Extra time moves the close by the same amount, so a
// student with extra time who starts at the last moment still gets all of it.

// Saves are still taken this long after the end, for the workspace's final
// autosave; then the server commits the work.
export const SUBMIT_GRACE_MS = 15 * 1000;

const MINUTE_MS = 60 * 1000;

export function isTimed(assignment) {
  return !!assignment?.time_limit_minutes;
}

export function effectiveLimitMinutes(assignment, override) {
  return override?.time_limit_minutes ?? assignment.time_limit_minutes;
}

// ms
export function effectiveClose(assignment, override) {
  const extra = Math.max(0, effectiveLimitMinutes(assignment, override) - assignment.time_limit_minutes);
  return Date.parse(assignment.closes_at) + extra * MINUTE_MS;
}

// ms
export function computeEndsAt(assignment, override, startedAt) {
  return Math.min(startedAt + effectiveLimitMinutes(assignment, override) * MINUTE_MS, effectiveClose(assignment, override));
}

// Where a student is, at `now` (ms):
//   not_open    - before the window opens
//   ready       - may press Start
//   in_progress - started, time left
//   ended       - started and out of time (or submitted)
//   closed      - the window closed before they started
export function attemptPhase(assignment, attempt, override, now) {
  if (attempt) {
    if (attempt.submitted_at) return 'ended';
    return now < Date.parse(attempt.ends_at) ? 'in_progress' : 'ended';
  }
  if (now < Date.parse(assignment.opens_at)) return 'not_open';
  if (now >= effectiveClose(assignment, override)) return 'closed';
  return 'ready';
}

// Saves are accepted while the attempt runs and briefly after it ends.
export function acceptsSaves(attempt, now) {
  return !!attempt && !attempt.submitted_at && now < Date.parse(attempt.ends_at) + SUBMIT_GRACE_MS;
}
