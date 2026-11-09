// Scoring rules shared by the server (feedback reviews) and the grading pages.
//
// A file's configured points are { total_points, extra_credit }. Regular files
// start at full marks and comment points adjust from there. Extra-credit files
// start at 0, earn only through positive comment points (capped at their
// total), and add to the earned total without raising the maximum.

export function fileScore({ total_points, extra_credit }, delta) {
  if (!extra_credit) return total_points + delta;
  return Math.min(total_points, Math.max(0, delta));
}

// The maximum an assignment is graded out of: regular files only.
export function totalMax(filePoints) {
  return filePoints.reduce((sum, fp) => sum + (fp.extra_credit ? 0 : fp.total_points), 0);
}

// Short label for a file's configured points, e.g. "5" or "5 EC".
export function pointsLabel({ total_points, extra_credit }) {
  return extra_credit ? `${total_points} EC` : String(total_points);
}
