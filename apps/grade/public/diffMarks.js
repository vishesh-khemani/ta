// Marks the lines a student changed from the starter code, the way hw's
// workspace marks changes in its editor gutter: a green bar for added lines, a
// blue bar for changed ones (hover shows what they replaced) and a red wedge
// where lines were deleted. Styles live in /diffMarks.css.
import { diffLines } from '/lineDiff.js';

const MAX_TITLE_LINES = 15;

// data: a /file response. lineCount: the lines shown (no trailing empty line).
// Returns null when there is nothing to compare with, else
//   { byLine: Map(1-based line -> { type, below, title }), added, removed, missing }.
export function starterDiff(data, lineCount) {
  const starter = data?.starter;
  if (typeof data?.content !== 'string' || !starter) return null;
  if (!starter.missing && typeof starter.content !== 'string') return null;
  const { marks, added, removed } = diffLines(starter.missing ? null : starter.content, data.content);
  const byLine = new Map();
  if (lineCount === 0) return { byLine, added, removed, missing: !!starter.missing };
  for (const m of marks) {
    // A mark on the file's trailing empty line (not shown) moves to the last line shown.
    const past = m.line >= lineCount;
    const line = (past ? lineCount - 1 : m.line) + 1;
    const below = m.type === 'deleted' && (m.below || past);
    const prev = byLine.get(line);
    // A line both changed and followed by a deletion keeps the change bar.
    if (prev && prev.type !== 'deleted') continue;
    byLine.set(line, { type: m.type, below, title: m.removed ? markTitle(m) : '' });
  }
  return { byLine, added, removed, missing: !!starter.missing };
}

// Gutter cell and line class for one line; '' and '' when unchanged.
export function markHtml(mark) {
  if (!mark) return { gutter: '<span class="diff-mark"></span>', lineClass: '' };
  const title = mark.title ? ` title="${escapeAttr(mark.title)}"` : '';
  return {
    gutter: `<span class="diff-mark ${mark.type}${mark.below ? ' below' : ''}"${title}></span>`,
    lineClass: mark.type === 'deleted' ? '' : ` diff-${mark.type}`,
  };
}

// '+3 −1' summary with a tooltip, or '' when there is no comparison.
export function summaryHtml(diff) {
  if (!diff) return '';
  const tip = 'Compared with the starter code (the repo’s first commit)';
  const text = diff.missing ? 'new file'
    : diff.added || diff.removed
      ? `<span class="diff-add">+${diff.added}</span> <span class="diff-del">−${diff.removed}</span>`
      : 'unchanged from starter';
  return `<span class="diff-summary" title="${tip}">${text}</span>`;
}

function markTitle({ type, removed }) {
  const shown = removed.slice(0, MAX_TITLE_LINES);
  const more = removed.length > shown.length ? `\n… ${removed.length - shown.length} more` : '';
  return `${type === 'deleted' ? 'Deleted' : 'Was'}:\n${shown.join('\n')}${more}`;
}

function escapeAttr(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
