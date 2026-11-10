// Draggable separators between the workspace panels. Widths are CSS
// variables on the .workspace element (--tree-w, --feedback-w, --solution-w),
// remembered per browser. Arrow keys nudge a focused separator; double-click
// restores its default.

const STORAGE_KEY = 'hw.workspace.widths';
const STEP = 20;
const MIN_SIDE = 160;
const MIN_EDITOR = 280;
const MIN_SOLUTION = 200;

function readWidths() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}; } catch { return {}; }
}

function writeWidths(widths) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(widths)); } catch { /* private mode */ }
}

export function initResizers(workspace, onResize) {
  const editorBody = workspace.querySelector('.editor-body');
  const widths = readWidths();

  // Largest width each panel may take while leaving the editor usable.
  function clamp(name, px) {
    const total = workspace.clientWidth;
    const treeW = widths.tree ?? 260;
    const feedbackW = widths.feedback ?? 380;
    const max = {
      tree: total - feedbackW - MIN_EDITOR - 12,
      feedback: total - treeW - MIN_EDITOR - 12,
      solution: editorBody.clientWidth - MIN_EDITOR - 6,
    }[name];
    const min = name === 'solution' ? MIN_SOLUTION : MIN_SIDE;
    return Math.round(Math.max(min, Math.min(px, max)));
  }

  function apply() {
    for (const name of ['tree', 'feedback', 'solution']) {
      if (widths[name] == null) workspace.style.removeProperty(`--${name}-w`);
      else workspace.style.setProperty(`--${name}-w`, `${widths[name]}px`);
    }
    onResize();
  }

  function set(name, px) {
    widths[name] = px == null ? undefined : clamp(name, px);
    apply();
    // A wider side panel narrows the editor area, which may no longer fit the solution.
    if (name !== 'solution' && widths.solution != null) {
      widths.solution = clamp('solution', widths.solution);
      apply();
    }
  }

  // Width a separator's panel would have with the pointer at clientX.
  function widthAt(name, clientX) {
    if (name === 'tree') return clientX - workspace.getBoundingClientRect().left;
    if (name === 'feedback') return workspace.getBoundingClientRect().right - clientX;
    return editorBody.getBoundingClientRect().right - clientX;
  }

  function currentWidth(name) {
    const panel = { tree: '.tree-panel', feedback: '.feedback-panel', solution: '.solution-pane' }[name];
    return workspace.querySelector(panel).getBoundingClientRect().width;
  }

  for (const handle of workspace.querySelectorAll('.resizer')) {
    const name = handle.dataset.resize;
    // The left separator grows its panel to the right; the others to the left.
    const direction = name === 'tree' ? 1 : -1;

    handle.addEventListener('pointerdown', e => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('dragging');
      document.body.classList.add('resizing');
      // Where on the handle it was grabbed, so the panel doesn't jump.
      const offset = widthAt(name, e.clientX) - currentWidth(name);
      let frame = 0;
      const move = ev => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => set(name, widthAt(name, ev.clientX) - offset));
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.classList.remove('dragging');
        document.body.classList.remove('resizing');
        writeWidths(widths);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up, { once: true });
      handle.addEventListener('pointercancel', up, { once: true });
    });

    handle.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const delta = (e.key === 'ArrowRight' ? STEP : -STEP) * direction;
      set(name, currentWidth(name) + delta);
      writeWidths(widths);
    });

    handle.addEventListener('dblclick', () => {
      set(name, null);
      writeWidths(widths);
    });
  }

  // Saved widths may not fit a smaller window.
  window.addEventListener('resize', () => {
    for (const name of ['tree', 'feedback', 'solution']) {
      if (widths[name] != null) widths[name] = clamp(name, widths[name]);
    }
    apply();
  });

  apply();
}
