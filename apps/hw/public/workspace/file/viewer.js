import { CodeEditor } from '/codeEditor.js';
import { WorkspaceModel } from '../model.js';
import { modeFor } from '../view.js';
import { makeWorkspaceClipboard, recordPageCopies } from '../clipboard.js';

// Read-only view of one workspace file (or the solution's copy, with
// source=solution) in its own window. Reloads when the window regains focus,
// so it follows saves made in the main workspace.
const params = new URLSearchParams(location.search);
const assignmentId = parseInt(params.get('assignment'), 10);
const path = params.get('path') ?? '';
const user = params.get('user');
const solution = params.get('source') === 'solution';

const model = new WorkspaceModel(assignmentId, user);
const editor = new CodeEditor(document.getElementById('viewer-editor'));
editor.setReadOnly(true);
editor.setMode(modeFor(path));
// Copying from the student's own file here may be pasted back in the
// workspace; the solution's text may not.
if (!solution && !user && Number.isFinite(assignmentId)) {
  const clipboard = makeWorkspaceClipboard(assignmentId);
  recordPageCopies(clipboard);
  editor.setPasteGuard({ isAllowed: () => true, onBlocked: () => {}, onCopy: text => clipboard.record(text) });
}

const label = document.getElementById('viewer-label');
label.textContent = solution ? 'Solution' : user ? `${user} · read-only` : 'Read-only';
label.classList.toggle('solution', solution);
document.getElementById('viewer-path').textContent = path;
document.title = `${path.split('/').pop()}${solution ? ' (solution)' : ''}`;

function showNote(text) {
  const note = document.getElementById('viewer-note');
  note.hidden = !text;
  note.textContent = text ?? '';
  document.querySelector('.viewer-body > .CodeMirror').style.display = text ? 'none' : '';
}

let lastContent = null;

async function load() {
  try {
    const data = solution ? await model.getSolutionFile(path) : await model.getFile(path);
    if (data.missing) return showNote('The solution has no file at this path.');
    if (data.binary) return showNote('Binary file — not shown.');
    if (data.tooBig) return showNote('File is too large to show.');
    showNote(null);
    // Only reload when the content changed, so the scroll position survives.
    if (data.content !== lastContent) {
      lastContent = data.content;
      editor.load(data.content);
    }
    editor.refresh();
    document.getElementById('viewer-meta').textContent = `Loaded ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    showNote(err.message);
  }
}

if (!Number.isFinite(assignmentId) || !path) {
  showNote('No file selected.');
} else {
  document.getElementById('refresh-btn').addEventListener('click', load);
  window.addEventListener('focus', load);
  load();
}
