// Line-level changes from an earlier version of a file to its current text:
// hw's workspace change gutter and grade's starter-code marks. Lines compare
// exactly, like git.

const MAX_CELLS = 4_000_000; // LCS table cap; past this the differing middle is one change

const splitLines = text => text.split(/\r\n?|\n/);

// base: the earlier text, or null when the file didn't exist then.
// Returns { marks, added, removed }: marks are by 0-based line of `current`,
//   { line, type: 'added' | 'modified', removed? } for changed lines (the
//   first line of a change carries the lines it replaced), and
//   { line, type: 'deleted', below, removed } where lines were deleted: above
//   `line`, or below it when the deletion was at the end of the file.
// added/removed count lines, as in git's --stat.
export function diffLines(base, current) {
  const a = base === null ? [] : splitLines(base);
  const b = splitLines(current);

  // Typical edits touch a small region; skip the common ends.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

  const hunks = []; // { removed: [text], at (b index), count (added lines) }
  const midA = a.slice(start, endA), midB = b.slice(start, endB);
  if (midA.length * midB.length > MAX_CELLS) {
    if (midA.length || midB.length) hunks.push({ removed: midA, at: start, count: midB.length });
  } else {
    collectHunks(midA, midB, start, hunks);
  }

  const marks = [];
  let added = 0, removed = 0;
  for (const h of hunks) {
    added += h.count;
    removed += h.removed.length;
    if (h.count > 0) {
      const type = h.removed.length ? 'modified' : 'added';
      for (let k = 0; k < h.count; k++) {
        marks.push(k === 0 && h.removed.length ? { line: h.at, type, removed: h.removed } : { line: h.at + k, type });
      }
    } else {
      const below = h.at >= b.length;
      marks.push({ line: below ? b.length - 1 : h.at, type: 'deleted', below, removed: h.removed });
    }
  }
  return { marks, added, removed };
}

// LCS walk over a and b (b's lines start at `offset` in the whole file).
function collectHunks(a, b, offset, hunks) {
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  let i = 0, j = 0, hunk = null;
  const flush = () => { if (hunk) hunks.push(hunk); hunk = null; };
  const open = () => (hunk ??= { removed: [], at: offset + j, count: 0 });
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { flush(); i++; j++; }
    else if (j >= m || (i < n && lcs[i + 1][j] >= lcs[i][j + 1])) { open().removed.push(a[i]); i++; }
    else { open().count++; j++; }
  }
  flush();
}
