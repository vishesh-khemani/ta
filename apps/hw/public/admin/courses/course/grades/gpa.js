// Maps a course percentage to a 4.0-scale GPA given the percentages that
// earn a 2.0 and a 4.0. Between them the scale is linear, and the same slope
// continues below the 2.0 cutoff. GPAs are rounded to the nearest 0.1, capped
// at 4.0, and anything under 0.7 becomes 0.0 (decimal grading's lowest pass).
export const MIN_PASSING_GPA = 0.7;

export function gpaFor(percent, threshold2, threshold4) {
  if (percent == null || !validThresholds(threshold2, threshold4)) return null;
  const raw = 2 + (2 * (percent - threshold2)) / (threshold4 - threshold2);
  if (raw >= 4) return 4;
  // The small nudge keeps values like 2.95 (stored as 2.9499...) rounding up.
  const rounded = Math.round(raw * 10 + 1e-9) / 10;
  return rounded < MIN_PASSING_GPA ? 0 : rounded;
}

export function validThresholds(threshold2, threshold4) {
  return Number.isFinite(threshold2) && Number.isFinite(threshold4) && threshold4 > threshold2;
}
