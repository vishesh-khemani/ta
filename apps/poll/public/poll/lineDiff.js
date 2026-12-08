// Line-level diff of a student's code against the starter code, for the
// instructor's responses view. Lines are compared ignoring trailing
// whitespace, and the starter is trimmed the way the server trims answers.

const MAX_CELLS = 1_000_000; // LCS table cap; past this, every line counts as changed

const splitLines = text => text.trim().split(/\r?\n/);

// Returns [{ type: 'same' | 'added' | 'removed', text }] in display order.
// Removed blank lines are left out: they are noise, e.g. the indented blank
// line in the Java/C++ skeletons that students type over.
export function diffLines(starter, answer) {
  const a = splitLines(starter ?? '');
  const b = splitLines(answer ?? '');
  const n = a.length, m = b.length;
  const key = s => s.trimEnd();

  if (n * m > MAX_CELLS) {
    return [...a.filter(text => text.trim()).map(text => ({ type: 'removed', text })), ...b.map(text => ({ type: 'added', text }))];
  }

  // lcs[i][j] = length of the LCS of a[i..] and b[j..]
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = key(a[i]) === key(b[j]) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (key(a[i]) === key(b[j]))            { out.push({ type: 'same',    text: b[j] }); i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) { out.push({ type: 'removed', text: a[i] }); i++; }
    else                                     { out.push({ type: 'added',   text: b[j] }); j++; }
  }
  while (i < n) out.push({ type: 'removed', text: a[i++] });
  while (j < m) out.push({ type: 'added',   text: b[j++] });
  return out.filter(l => l.type !== 'removed' || l.text.trim());
}
