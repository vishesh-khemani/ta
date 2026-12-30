import { diffLines } from '../../../shared/client/lineDiff.js';

const splitLines = text => text.split(/\r\n?|\n/);

// Roughly how many characters a save added and removed: a line diff, then
// within each changed block only the part between its common start and end,
// so fixing one character of a long line counts as one character, not the
// line. Moving code counts as removing and adding it.
export function saveDiff(before, after) {
  if (before === after) return { added: 0, removed: 0 };
  const lines = splitLines(after);
  const { marks } = diffLines(before, after);
  let added = 0, removed = 0;
  for (const hunk of hunks(marks)) {
    const newText = hunk.count ? lines.slice(hunk.at, hunk.at + hunk.count).join('\n') : '';
    const oldText = hunk.removed.join('\n');
    const same = commonEnds(oldText, newText);
    added += newText.length - same;
    removed += oldText.length - same;
  }
  return { added, removed };
}

// Groups diffLines' per-line marks back into changed blocks:
// { at, count (lines of the new text), removed (old lines) }.
function hunks(marks) {
  const out = [];
  let current = null;
  for (const m of marks) {
    if (m.type === 'deleted') {
      current = null;
      out.push({ at: 0, count: 0, removed: m.removed });
      continue;
    }
    const continues = current && m.line === current.at + current.count && !m.removed
      && (m.type === 'added') === current.added;
    if (continues) {
      current.count++;
    } else {
      current = { at: m.line, count: 1, removed: m.removed ?? [], added: m.type === 'added' };
      out.push(current);
    }
  }
  return out;
}

// Characters shared at the start and end of a and b, without overlapping.
function commonEnds(a, b) {
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a[start] === b[start]) start++;
  let end = 0;
  while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return start + end;
}
