// What the student copied inside the workspace (its editor, file views,
// feedback and test output), so pasting it back is allowed while pasting from
// anywhere else is blocked. Kept in localStorage per assignment so the
// pop-out file windows share it. This only stops casual pasting: the server
// also checks what reaches it (see the README's "Edit activity").

const MAX_ENTRIES = 20;
const MAX_ENTRY_CHARS = 50_000;
// A name or a few tokens isn't worth blocking.
export const MAX_FREE_PASTE = 40;

// Line endings, non-breaking spaces and trailing whitespace differ between
// what was selected and what the clipboard hands back.
export function normalizeClip(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/ /g, ' ')
    .split('\n').map(line => line.trimEnd()).join('\n')
    .trim();
}

export function makeWorkspaceClipboard(assignmentId, storage = globalThis.localStorage) {
  const key = `hw-clip:${assignmentId}`;
  const read = () => {
    try {
      const entries = JSON.parse(storage?.getItem(key) ?? '[]');
      return Array.isArray(entries) ? entries.filter(e => typeof e === 'string') : [];
    } catch {
      return [];
    }
  };
  return {
    record(text) {
      const clip = normalizeClip(text);
      if (clip.length <= MAX_FREE_PASTE || clip.length > MAX_ENTRY_CHARS) return;
      const entries = [clip, ...read().filter(e => e !== clip)].slice(0, MAX_ENTRIES);
      try { storage?.setItem(key, JSON.stringify(entries)); } catch {}
    },
    // Short text, or text inside something copied here.
    isAllowed(text) {
      const clip = normalizeClip(text);
      return clip.length <= MAX_FREE_PASTE || read().some(entry => entry.includes(clip));
    },
  };
}

// Records every copy or cut made on this page (selections in panels, test
// output, read-only views), except inside an element matching `ignore` (the
// solution pane). The editor reports its own copies too, since CodeMirror's
// line-wise copy has no page selection.
export function recordPageCopies(clipboard, { doc = document, ignore = null } = {}) {
  for (const type of ['copy', 'cut']) {
    doc.addEventListener(type, () => {
      const selection = doc.getSelection?.();
      const node = selection?.anchorNode;
      const el = node?.nodeType === 1 ? node : node?.parentElement;
      if (ignore && el?.closest?.(ignore)) return;
      clipboard.record(selection?.toString() ?? '');
    });
  }
}
