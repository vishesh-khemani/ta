// Signals in a student's workspace edit activity that are worth a look. None
// is proof of anything: each says where the code didn't arrive the way typed
// code does, for a grader to ask the student about.

export const THRESHOLDS = {
  // A save adding this many more characters than were typed or pasted from
  // inside the workspace since the previous save...
  unexplainedChars: 200,
  // ...that are also at least this share of what it added.
  unexplainedShare: 0.5,
  // Characters pasted into one file in one minute, of text copied inside the
  // workspace (e.g. a large block from elsewhere in the repo).
  largePasteChars: 500,
  // Characters typed into one file in one minute: 15 a second, sustained.
  typedPerMinute: 900,
  // Active time below this share of the class median, while adding at least
  // half the class median of code.
  lowActiveShare: 0.1,
  // Class figures need this many students with activity.
  minClassSize: 5,
};

const COUNTERS = ['typed_chars', 'paste_chars', 'history_chars', 'deleted_chars', 'changes', 'active_ms', 'blocked_pastes', 'blocked_chars'];

export function unexplainedChars(save) {
  return Math.max(0, save.added_chars - save.explained_chars);
}

export function isUnexplainedSave(save) {
  const extra = unexplainedChars(save);
  return extra > THRESHOLDS.unexplainedChars && extra >= THRESHOLDS.unexplainedShare * save.added_chars;
}

// totals: the activity counters summed (one row of sums, or null); saves: the
// student's saves. Returns the figures graders see first.
export function summarize(totals, saves) {
  const sums = Object.fromEntries(COUNTERS.map(c => [c, totals?.[c] ?? 0]));
  return {
    ...sums,
    saves: saves.length,
    added_chars: saves.reduce((n, s) => n + s.added_chars, 0),
    unexplained_chars: saves.reduce((n, s) => n + unexplainedChars(s), 0),
    first_at: totals?.first_at ?? saves[0]?.saved_at ?? null,
    last_at: totals?.last_at ?? saves.at(-1)?.saved_at ?? null,
  };
}

export function sumBuckets(buckets) {
  if (buckets.length === 0) return null;
  const sums = Object.fromEntries(COUNTERS.map(c => [c, buckets.reduce((n, b) => n + b[c], 0)]));
  return {
    ...sums,
    max_paste_bucket: Math.max(...buckets.map(b => b.paste_chars)),
    max_typed_bucket: Math.max(...buckets.map(b => b.typed_chars)),
    first_at: buckets[0].bucket_start,
    last_at: buckets.at(-1).bucket_start,
  };
}

// Every flag for one student, oldest first: { type, at, path, ... }.
export function studentFlags(buckets, saves) {
  const flags = [];
  for (const s of saves) {
    if (isUnexplainedSave(s)) {
      flags.push({ type: 'unexplained_insert', at: s.saved_at, path: s.file_path, added: s.added_chars, explained: s.explained_chars });
    }
  }
  for (const b of buckets) {
    if (b.blocked_pastes > 0) flags.push({ type: 'blocked_paste', at: b.bucket_start, path: b.file_path, count: b.blocked_pastes, chars: b.blocked_chars });
    if (b.paste_chars > THRESHOLDS.largePasteChars) flags.push({ type: 'large_paste', at: b.bucket_start, path: b.file_path, chars: b.paste_chars, largest: b.max_paste });
    if (b.typed_chars > THRESHOLDS.typedPerMinute) flags.push({ type: 'fast_typing', at: b.bucket_start, path: b.file_path, chars: b.typed_chars });
  }
  return flags.sort((x, y) => x.at.localeCompare(y.at));
}

// The overview's flag kinds for a student, from summed totals and saves:
// { unexplained_insert: n, blocked_paste: n, large_paste: bool, fast_typing: bool }.
export function flagCounts(totals, saves) {
  return {
    unexplained_insert: saves.filter(isUnexplainedSave).length,
    blocked_paste: totals?.blocked_pastes ?? 0,
    large_paste: (totals?.max_paste_bucket ?? 0) > THRESHOLDS.largePasteChars,
    fast_typing: (totals?.max_typed_bucket ?? 0) > THRESHOLDS.typedPerMinute,
  };
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Class medians over students who did anything, or null for a small class.
export function classContext(summaries) {
  const active = summaries.filter(s => s.saves > 0 || s.changes > 0);
  if (active.length < THRESHOLDS.minClassSize) return null;
  return {
    students: active.length,
    median_active_ms: median(active.map(s => s.active_ms)),
    median_added_chars: median(active.map(s => s.added_chars)),
  };
}

// A student who added a typical amount of code in a small part of the
// typical time.
export function isLowActiveTime(summary, context) {
  if (!context || !context.median_active_ms || !context.median_added_chars) return false;
  return summary.active_ms < THRESHOLDS.lowActiveShare * context.median_active_ms
    && summary.added_chars >= 0.5 * context.median_added_chars;
}
