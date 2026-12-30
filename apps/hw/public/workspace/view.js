import { renderUserBadge } from '/user.js';
import { escapeHtml, renderTestHierarchy } from '/testResults.js';
import { renderFileTree, autoExpandDir } from '/fileTree.js';
import { CodeEditor } from '/codeEditor.js';
import { initResizers } from './resizers.js';

const MODES = { java: 'java', cpp: 'cpp', cc: 'cpp', h: 'cpp', hpp: 'cpp', py: 'python', js: 'javascript', mjs: 'javascript' };

export function modeFor(path) {
  return MODES[path.split('.').pop().toLowerCase()] ?? '';
}

export class WorkspaceView {
  constructor() {
    this._content = document.getElementById('content');
    this._editor = null;
  }

  renderUser(user) {
    renderUserBadge(document.getElementById('user-badge'), user);
  }

  renderRepoName(name, repoUrl) {
    document.getElementById('repo-name').textContent = name;
    const link = document.getElementById('github-link');
    link.hidden = !repoUrl;
    if (repoUrl) link.href = repoUrl;
  }

  renderMessage(text, { error = false } = {}) {
    this._content.innerHTML = `<div class="center-msg"><p class="${error ? 'error-msg' : ''}">${escapeHtml(text)}</p></div>`;
  }

  // Before a timed assignment is started: when it opens, how long it lasts,
  // and Start (which takes a second click, so it can't start by accident).
  renderTimedGate(timed, onStart) {
    const at = iso => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const limit = `${timed.limitMinutes} minute${timed.limitMinutes === 1 ? '' : 's'}`;
    const body = {
      not_open: `<p>This is a timed assignment. It opens <strong>${escapeHtml(at(timed.opensAt))}</strong>, and you'll have ${limit} from when you press Start.</p>`,
      ready: `<p>This is a timed assignment. You'll have <strong>${limit}</strong> from when you press Start, ending at <strong>${escapeHtml(at(timed.closesAt))}</strong> at the latest.</p>
        <p>The timer keeps running if you close this page. When time is up, your saved work is committed for you.</p>
        <button id="start-btn" class="primary-btn">Start</button>
        <p id="start-error" class="error-msg"></p>`,
      closed: `<p>This timed assignment closed ${escapeHtml(at(timed.closesAt))}.</p>`,
    }[timed.phase] ?? '';
    this._content.innerHTML = `<div class="center-msg timed-gate">${body}</div>`;
    const btn = document.getElementById('start-btn');
    if (!btn) return;
    let armed = false;
    btn.addEventListener('click', async () => {
      if (!armed) {
        armed = true;
        btn.textContent = `Start now: ${limit} begins`;
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Starting…';
      try {
        await onStart();
      } catch (err) {
        btn.disabled = false;
        armed = false;
        btn.textContent = 'Start';
        document.getElementById('start-error').textContent = err.message;
      }
    });
  }

  // The countdown in the toolbar, or null to hide it. level: '', 'warn' or 'urgent'.
  renderTimer(text, level = '') {
    const el = document.getElementById('timer');
    if (!el) return;
    el.hidden = text === null;
    el.textContent = text ?? '';
    el.className = `timer-pill${level ? ` ${level}` : ''}`;
  }

  // "Submit now", for a running timed attempt. Takes a second click.
  showSubmitNow(onSubmit) {
    const btn = document.getElementById('submit-btn');
    if (!btn) return;
    btn.hidden = !onSubmit;
    if (!onSubmit) return;
    let timer = null;
    btn.onclick = async () => {
      if (!timer) {
        btn.textContent = 'Click again to end and submit';
        timer = setTimeout(() => { timer = null; btn.textContent = 'Submit now'; }, 5000);
        return;
      }
      clearTimeout(timer);
      btn.disabled = true;
      btn.textContent = 'Submitting…';
      try {
        await onSubmit();
      } finally {
        timer = null;
        btn.disabled = false;
        btn.textContent = 'Submit now';
      }
    };
  }

  renderNotCloned({ asAdmin = false } = {}, onClone) {
    this._content.innerHTML = `<div class="center-msg">
      <p>${asAdmin
        ? 'This student hasn\'t opened their workspace yet. Opening it clones their repo as it is on GitHub.'
        : 'Make a copy of your repo on the server to edit files, run the tests and commit your work.'}</p>
      <button id="clone-btn" class="primary-btn">Open workspace</button>
      <p id="clone-error" class="error-msg"></p>
    </div>`;
    const btn = document.getElementById('clone-btn');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Cloning…';
      try {
        await onClone();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Open workspace';
        document.getElementById('clone-error').textContent = err.message;
      }
    });
  }

  // Builds the three-panel layout once; later updates go through the
  // narrower render* methods below.
  renderWorkspace(handlers) {
    this._handlers = handlers;
    this._content.innerHTML = `
      <div class="toolbar">
        <button id="save-btn" class="primary-btn" title="Save (Ctrl/Cmd-S)" disabled>Save</button>
        <button id="run-btn">Run tests</button>
        <button id="run-main-btn" title="Run a program's main method" hidden>Run program</button>
        <label><input type="checkbox" id="autorun"> Run tests on save</label>
        ${handlers.solutionAvailable ? '<label><input type="checkbox" id="show-solution"> Show solution</label>' : ''}
        <label title="Mark lines that changed since this commit">Compare with
          <select id="diff-base"><option value="HEAD">Latest commit</option><option value="">Nothing</option></select>
        </label>
        <span class="spacer"></span>
        <span id="sync-status" class="status-pill"></span>
        <button id="pull-btn" hidden>Pull</button>
        <span id="timer" class="timer-pill" role="timer" aria-live="off" hidden></span>
        <button id="commit-btn">Commit &amp; push</button>
        <button id="submit-btn" class="primary-btn" hidden>Submit now</button>
      </div>
      <div id="notice"></div>
      <div class="workspace">
        <div class="tree-panel" id="tree-panel">
          <label class="tree-filter"><input type="checkbox" id="editable-only"> Editable files only</label>
          <ul class="file-tree" id="file-tree"></ul>
        </div>
        <div class="resizer" data-resize="tree" role="separator" aria-orientation="vertical" aria-label="Resize file tree" tabindex="0" title="Drag to resize · double-click to reset"></div>
        <div class="editor-panel">
          <div class="editor-header" id="editor-header"><span class="editor-empty">Select a file</span></div>
          <div id="readonly-banner" class="readonly-banner" hidden></div>
          <div class="editor-body">
            <div class="editor-pane"><textarea id="editor"></textarea></div>
            <div class="resizer" data-resize="solution" id="solution-resizer" role="separator" aria-orientation="vertical" aria-label="Resize solution" tabindex="0" title="Drag to resize · double-click to reset" hidden></div>
            <div class="editor-pane solution-pane" id="solution-pane" hidden>
              <div class="pane-label">Solution <button class="popout-btn" id="solution-popout-btn" title="Open the solution file read-only in a new window">Open in new window</button></div>
              <div class="pane-body"><div class="pane-note" id="solution-note" hidden></div><textarea id="solution-editor"></textarea></div>
            </div>
          </div>
        </div>
        <div class="resizer" data-resize="feedback" role="separator" aria-orientation="vertical" aria-label="Resize feedback panel" tabindex="0" title="Drag to resize · double-click to reset"></div>
        <div class="feedback-panel">
          <div id="grader-feedback"></div>
          <div id="program-run" hidden>
            <h2>Run program</h2>
            <label class="run-field">Program
              <select id="main-select"></select>
            </label>
            <label class="run-field">Arguments
              <input id="run-args" type="text" placeholder='e.g. 5 "two words"' autocomplete="off" spellcheck="false">
            </label>
            <label class="run-field">Input (stdin)
              <textarea id="run-stdin" rows="3" spellcheck="false" placeholder="Typed into the program's standard input"></textarea>
            </label>
            <div id="program-output"></div>
          </div>
          <div id="test-feedback"></div>
        </div>
      </div>`;

    this._editor = new CodeEditor(document.getElementById('editor'));
    this._editor.setReadOnly('nocursor');
    this._editor.onChange(value => handlers.onEdit(value));
    this._editor.onEdit(edit => handlers.onEditStats?.(edit));
    initResizers(this._content.querySelector('.workspace'), () => {
      this._editor.refresh();
      this._solution?.refresh();
    });
    if (handlers.solutionAvailable) {
      this._solution = new CodeEditor(document.getElementById('solution-editor'));
      this._solution.setReadOnly(true);
      const toggle = document.getElementById('show-solution');
      toggle.checked = handlers.showSolution;
      toggle.addEventListener('change', () => handlers.onShowSolutionChange(toggle.checked));
      document.getElementById('solution-popout-btn').addEventListener('click', () => handlers.onPopOutSolution());
    }

    document.getElementById('save-btn').addEventListener('click', () => handlers.onSave());
    document.getElementById('run-btn').addEventListener('click', () => handlers.onRunTests());
    document.getElementById('run-main-btn').addEventListener('click', () => handlers.onRunProgram());
    document.getElementById('pull-btn').addEventListener('click', () => handlers.onPull());
    document.getElementById('commit-btn').addEventListener('click', () => handlers.onCommit());
    const diffBase = document.getElementById('diff-base');
    diffBase.addEventListener('change', () => handlers.onDiffBaseChange(diffBase.value));
    const autorun = document.getElementById('autorun');
    autorun.checked = handlers.autorun;
    autorun.addEventListener('change', () => handlers.onAutorunChange(autorun.checked));
    document.getElementById('editable-only').addEventListener('change', e => {
      document.getElementById('tree-panel').classList.toggle('editable-only', e.target.checked);
    });

    const treePanel = document.getElementById('tree-panel');
    treePanel.addEventListener('toggle', e => { if (e.target.open) autoExpandDir(e.target); }, true);
    treePanel.addEventListener('click', e => {
      const el = e.target.closest('.tree-file-name');
      if (el?.dataset.path) handlers.onOpenFile(el.dataset.path);
    });
    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        handlers.onSave();
      }
    });
  }

  // modifiedTitle: what the M marks mean, e.g. 'Changed since abc1234'.
  renderTree(tree, editable, modified, modifiedTitle = 'Changed since last commit') {
    const el = document.getElementById('file-tree');
    const openDirs = new Set([...el.querySelectorAll('details.tree-dir[open] > summary')].map(s => s.textContent));
    el.innerHTML = renderFileTree(tree, {
      fileExtra: node => {
        if (modified.has(node.path)) return `<span class="tree-mark modified" title="${escapeHtml(modifiedTitle)}">M</span>`;
        if (editable.has(node.path)) return '<span class="tree-mark editable" title="You can edit this file">✎</span>';
        return '';
      },
    });
    for (const item of el.querySelectorAll('.tree-file-item')) {
      if (editable.has(item.querySelector('.tree-file-name').dataset.path)) item.classList.add('is-editable');
    }
    // Keep directories open across refreshes, and reveal every editable file
    // on first render so students see where to work.
    for (const details of el.querySelectorAll('details.tree-dir')) {
      const name = details.querySelector(':scope > summary').textContent;
      if (openDirs.has(name) || details.querySelector('.is-editable')) details.open = true;
    }
  }

  setActiveFile(path) {
    for (const el of document.querySelectorAll('.tree-file-name')) {
      el.classList.toggle('active', el.dataset.path === path);
    }
  }

  renderFile(path, data, { editable, writable, asAdmin = false }) {
    const header = document.getElementById('editor-header');
    const banner = document.getElementById('readonly-banner');
    this._editor.setDiffMarks([]);
    if (data.binary || data.tooBig) {
      header.innerHTML = `<span>${escapeHtml(path)}</span>`;
      banner.hidden = false;
      banner.textContent = data.binary ? 'Binary file — not shown.' : 'File is too large to show.';
      this._editor.load('');
      this._editor.setReadOnly('nocursor');
      return;
    }
    header.innerHTML = `<span id="editor-path">${escapeHtml(path)}</span><span class="dirty-dot" id="dirty-dot" hidden>●</span>
      <span class="diff-summary" id="diff-summary"></span>
      <span class="editor-actions">${editable ? '<button id="discard-btn" title="Restore the last committed version">Discard changes</button>' : ''}<button id="popout-btn" title="Open the saved version read-only in a new window">Open in new window</button></span>`;
    document.getElementById('discard-btn')?.addEventListener('click', () => this._handlers.onDiscard());
    document.getElementById('popout-btn').addEventListener('click', () => this._handlers.onPopOut(path));
    banner.hidden = editable;
    banner.textContent = asAdmin ? 'View only — admin view of a student\'s workspace.'
      : !writable ? 'View only — this assignment is locked.'
      : 'View only — this file isn\'t graded, so it can\'t be edited here.';
    this._editor.setMode(modeFor(path));
    this._editor.load(data.content);
    this._editor.setReadOnly(!editable);
    this._editor.refresh();
  }

  // Fills "Compare with": the latest commit (followed as new commits land),
  // nothing, then older commits by sha. `selected` is 'HEAD', '' or a sha.
  setCommits(commits, selected) {
    const select = document.getElementById('diff-base');
    const [head, ...older] = commits;
    const label = c => `${c.sha.slice(0, 7)} · ${truncate(c.subject, 40)}`;
    select.innerHTML = `<option value="HEAD">Latest commit${head ? ` (${escapeHtml(head.sha.slice(0, 7))})` : ''}</option>
      <option value="">Nothing</option>
      ${older.length ? `<optgroup label="Earlier commits">${older.map(c =>
        `<option value="${escapeHtml(c.sha)}" title="${escapeHtml(`${c.subject} — ${c.author}, ${formatDate(c.date)}`)}">${escapeHtml(label(c))}</option>`).join('')}</optgroup>` : ''}`;
    select.value = [...select.options].some(o => o.value === selected) ? selected : 'HEAD';
    return select.value;
  }

  // diff: { marks, added, removed, label, missing } from the controller, or
  // null to clear. label names the commit, e.g. 'abc1234'.
  renderDiff(diff) {
    const summary = document.getElementById('diff-summary');
    if (!diff) {
      this._editor.setDiffMarks([]);
      if (summary) summary.textContent = '';
      return;
    }
    this._editor.setDiffMarks(diff.marks.map(m => ({ ...m, title: m.removed && diffTitle(m) })));
    if (!summary) return;
    summary.title = `Compared with ${diff.label}`;
    summary.innerHTML = diff.missing ? `new since ${escapeHtml(diff.label)}`
      : diff.added || diff.removed
        ? `<span class="diff-add">+${diff.added}</span> <span class="diff-del">−${diff.removed}</span> vs ${escapeHtml(diff.label)}`
        : `unchanged since ${escapeHtml(diff.label)}`;
  }

  setSolutionVisible(visible) {
    if (!this._solution) return;
    document.getElementById('solution-pane').hidden = !visible;
    document.getElementById('solution-resizer').hidden = !visible;
    this._editor.refresh();
    if (visible) this._solution.refresh();
  }

  // data: the solution-file response, or null while loading.
  renderSolution(path, data) {
    if (!this._solution) return;
    const note = document.getElementById('solution-note');
    const wrapper = document.querySelector('.pane-body > .CodeMirror');
    const message = !data ? 'Loading…'
      : data.missing ? 'The solution has no file at this path.'
      : data.binary ? 'Binary file — not shown.'
      : data.tooBig ? 'File is too large to show.'
      : data.error ?? null;
    note.hidden = !message;
    note.textContent = message ?? '';
    wrapper.style.display = message ? 'none' : '';
    if (message) return;
    this._solution.setMode(modeFor(path));
    this._solution.load(data.content);
    this._solution.refresh();
  }

  renderDirty(dirty) {
    const dot = document.getElementById('dirty-dot');
    if (dot) dot.hidden = !dirty;
    document.getElementById('save-btn').disabled = !dirty;
  }

  renderSyncStatus({ writable, locked, asAdmin = false, changes, behind, editableCount, timeUp = false }) {
    const pill = document.getElementById('sync-status');
    const pull = document.getElementById('pull-btn');
    const commit = document.getElementById('commit-btn');
    pill.className = 'status-pill';
    if (asAdmin) {
      pill.classList.add('warn');
      pill.textContent = changes > 0 ? `Admin view — ${changes} uncommitted file${changes === 1 ? '' : 's'}` : 'Admin view — read-only';
    } else if (locked) {
      pill.classList.add('locked');
      pill.textContent = timeUp ? 'Time is up — view and test only' : 'Locked — view and test only';
    } else if (editableCount === 0) {
      pill.classList.add('warn');
      pill.textContent = 'No editable files yet';
    } else if (changes > 0) {
      pill.classList.add('warn');
      pill.textContent = `${changes} uncommitted file${changes === 1 ? '' : 's'}`;
    } else {
      pill.textContent = 'Up to date with your last commit';
    }
    pull.hidden = !(writable && behind > 0);
    pull.textContent = `Pull ${behind ?? ''} new commit${behind === 1 ? '' : 's'}`;
    commit.hidden = !writable;
    commit.disabled = changes === 0;
  }

  renderBusy(action, busy) {
    const ids = { run: 'run-btn', runMain: 'run-main-btn', commit: 'commit-btn', pull: 'pull-btn', save: 'save-btn' };
    const labels = { run: ['Run tests', 'Running tests…'], runMain: ['Run program', 'Running…'], commit: ['Commit & push', 'Pushing…'], pull: [null, 'Pulling…'], save: ['Save', 'Saving…'] };
    const btn = document.getElementById(ids[action]);
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = labels[action][1];
      btn.disabled = true;
    } else {
      btn.textContent = labels[action][0] ?? btn.dataset.label;
      btn.disabled = false;
    }
  }

  // Tells the student what is recorded, once, in the toolbar.
  showActivityNote() {
    const spacer = this._content.querySelector('.toolbar .spacer');
    if (!spacer || this._content.querySelector('.activity-note')) return;
    spacer.insertAdjacentHTML('beforebegin', '<span class="activity-note" title="Your instructor sees how many characters you typed and pasted, and when. Not what you typed.">Edit activity is recorded</span>');
  }

  // Blocks pasting into the editor from outside the workspace (see clipboard.js).
  setPasteGuard(guard) {
    this._editor?.setPasteGuard(guard);
  }

  showNotice(text, { error = false } = {}) {
    document.getElementById('notice').innerHTML = text
      ? `<p class="notice${error ? ' error' : ''}">${escapeHtml(text)}</p>`
      : '';
  }

  // What to run: { path, args, stdin } from the "Run program" fields.
  programInput() {
    return {
      path: document.getElementById('main-select').value,
      args: splitArgs(document.getElementById('run-args').value),
      stdin: document.getElementById('run-stdin').value,
    };
  }

  // Shows the "Run program" button and section only when there is a main
  // class, and refills the class list. Typed args and stdin are left alone;
  // the chosen class stays chosen if it still exists, else `openPath` is
  // picked when it has a main.
  setMainClasses(mainClasses, openPath = null) {
    const select = document.getElementById('main-select');
    const previous = select.value;
    select.innerHTML = mainClasses.map(m =>
      `<option value="${escapeHtml(m.path)}">${escapeHtml(m.className)}</option>`).join('');
    const paths = new Set(mainClasses.map(m => m.path));
    if (paths.has(previous)) select.value = previous;
    else if (paths.has(openPath)) select.value = openPath;
    document.getElementById('run-main-btn').hidden = mainClasses.length === 0;
    document.getElementById('program-run').hidden = mainClasses.length === 0;
  }

  selectMainClass(path) {
    const select = document.getElementById('main-select');
    if (select && [...select.options].some(o => o.value === path)) select.value = path;
  }

  // result: { stdout, stderr, exitCode, compileFailed, timedOut, className }, or null.
  renderProgramOutput(result, { running = false, error = null } = {}) {
    const el = document.getElementById('program-output');
    if (!el) return;
    if (running) {
      el.innerHTML = '<p class="ran-at">Compiling and running…</p>';
      return;
    }
    if (error) {
      el.innerHTML = `<pre class="test-run-error-msg">${escapeHtml(error)}</pre>`;
      return;
    }
    if (!result) {
      el.innerHTML = '';
      return;
    }
    const { stdout, stderr, exitCode, compileFailed, timedOut, className } = result;
    const summary = compileFailed ? 'Compilation failed'
      : timedOut ? 'Stopped: took too long or printed too much'
      : `${escapeHtml(className ?? '')} exited with code ${exitCode}`;
    el.innerHTML = `<p class="ran-at ${compileFailed || exitCode !== 0 ? 'run-failed' : ''}">${summary} · ${escapeHtml(new Date().toLocaleTimeString())}</p>
      ${stdout ? `<pre class="program-stream">${escapeHtml(stdout)}</pre>` : ''}
      ${stderr ? `<pre class="program-stream stderr">${escapeHtml(stderr)}</pre>` : ''}
      ${!stdout && !stderr ? '<p class="ran-at">(no output)</p>' : ''}`;
  }

  renderFeedback(run, { running = false } = {}) {
    const el = document.getElementById('test-feedback');
    if (running) {
      el.innerHTML = '<h2>Test feedback</h2><p class="ran-at">Running tests…</p>';
      return;
    }
    if (!run) {
      el.innerHTML = '<h2>Test feedback</h2><p class="ran-at">Run the tests to see which pass. Each run shows what changed since the last one.</p>';
      return;
    }
    const { results, delta, ranAt } = run;
    const change = delta?.previousPassed != null ? delta.passed - delta.previousPassed : 0;
    const changeHtml = change
      ? `<span class="score-change ${change > 0 ? 'up' : 'down'}">(${change > 0 ? '+' : ''}${change})</span>`
      : '';
    const chips = (title, keys, cls) => keys?.length
      ? `<div class="chip-group"><h3>${title}</h3>${keys.map(k => `<span class="chip ${cls}">${escapeHtml(shortKey(k))}</span>`).join('')}</div>`
      : '';
    const body = results.run_error
      ? `<pre class="test-run-error-msg">${escapeHtml(results.run_error)}</pre>`
      : `<div class="test-hierarchy">${renderTestHierarchy(results.packages ?? [])}</div>`;
    el.innerHTML = `<h2>Test feedback</h2>
      <p class="score-line">${delta.passed} / ${delta.total} passing${changeHtml}</p>
      <p class="ran-at">${escapeHtml(ranAt ?? '')}</p>
      ${chips('Newly passing', delta.newlyPassing, 'pass')}
      ${chips('Newly failing', delta.newlyFailing, 'fail')}
      ${chips('Still failing', delta.stillFailing, 'still')}
      ${body}`;
  }

  // data: { reviews, comments, prUrl }, { error }, or null while loading.
  renderGraderFeedback(data, onJump) {
    const el = document.getElementById('grader-feedback');
    if (!data) {
      el.innerHTML = '<h2>Grader feedback</h2><p class="ran-at">Loading…</p>';
      return;
    }
    if (data.error) {
      el.innerHTML = `<h2>Grader feedback</h2><p class="ran-at">${escapeHtml(data.error)}</p>`;
      return;
    }
    const { reviews, comments, prUrl } = data;
    const prLink = prUrl ? ` <a class="pr-link" href="${escapeHtml(prUrl)}" target="_blank" rel="noopener">View PR</a>` : '';
    if (reviews.length === 0 && comments.length === 0) {
      el.innerHTML = `<h2>Grader feedback${prLink}</h2><p class="ran-at">No feedback has been posted yet.</p>`;
      return;
    }
    el.innerHTML = `<details class="grader-details" open>
      <summary><h2>Grader feedback (${comments.length} comment${comments.length === 1 ? '' : 's'})${prLink}</h2></summary>
      <div id="review-list"></div>
      <ul class="comment-index" id="comment-index"></ul>
    </details>`;
    const list = document.getElementById('review-list');
    for (const review of reviews) {
      const item = document.createElement('div');
      item.className = 'review';
      item.innerHTML = `<div class="review-meta">${escapeHtml(review.user ?? '')} · ${escapeHtml(formatDate(review.submittedAt))}</div><div class="review-body markdown"></div>`;
      item.querySelector('.review-body').append(githubHtml(review.bodyHtml));
      list.append(item);
    }
    const index = document.getElementById('comment-index');
    for (const c of comments) {
      const li = document.createElement('li');
      li.innerHTML = `<button class="comment-jump" title="Show in the editor">${escapeHtml(c.path)}${c.line ? `:${c.line}` : ''}</button>${c.outdated ? ' <span class="outdated-tag" title="The code changed after this comment was made">outdated</span>' : ''}<div class="comment-body markdown"></div>`;
      li.querySelector('.comment-body').append(githubHtml(c.bodyHtml));
      li.querySelector('.comment-jump').addEventListener('click', () => onJump(c));
      index.append(li);
    }
  }

  // Review comments for the open file, shown under the lines they refer to.
  renderInlineComments(comments) {
    this._editor.clearLineWidgets();
    for (const c of comments) {
      if (!c.line) continue;
      const node = document.createElement('div');
      node.className = `inline-comment${c.outdated ? ' outdated' : ''}`;
      node.innerHTML = `<div class="inline-comment-meta">${escapeHtml(c.user ?? 'Grader')}${c.outdated ? ' · outdated' : ''}</div><div class="markdown"></div>`;
      node.querySelector('.markdown').append(githubHtml(c.bodyHtml));
      this._editor.addLineWidget(c.line, node);
    }
  }

  scrollToLine(line) {
    this._editor.scrollToLine(line);
  }

  // Resolves with the commit message, or null if cancelled.
  askCommitMessage(files) {
    const dialog = document.getElementById('commit-dialog');
    document.getElementById('commit-files').innerHTML = files.map(f => `<li>${escapeHtml(f)}</li>`).join('');
    const message = document.getElementById('commit-message');
    message.value = '';
    dialog.showModal();
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        resolve(dialog.returnValue === 'commit' && message.value.trim() ? message.value.trim() : null);
      }, { once: true });
    });
  }
}

// GitHub's body_html is already sanitized; this strips anything active
// anyway and opens links in a new tab.
function githubHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = html ?? '';
  for (const el of template.content.querySelectorAll('script, style, iframe, object, embed, form, input, button')) el.remove();
  for (const el of template.content.querySelectorAll('*')) {
    for (const attr of [...el.attributes]) {
      const value = attr.value.trim().toLowerCase();
      if (attr.name.startsWith('on') || ((attr.name === 'href' || attr.name === 'src') && value.startsWith('javascript:'))) {
        el.removeAttribute(attr.name);
      }
    }
    if (el.tagName === 'A') {
      el.target = '_blank';
      el.rel = 'noopener';
    }
  }
  return template.content;
}

const MAX_TITLE_LINES = 15;

// Hover text for a change mark: the lines it removed or replaced.
function diffTitle({ type, removed }) {
  const shown = removed.slice(0, MAX_TITLE_LINES);
  const more = removed.length > shown.length ? `\n… ${removed.length - shown.length} more` : '';
  return `${type === 'deleted' ? 'Deleted' : 'Was'}:\n${shown.join('\n')}${more}`;
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function formatDate(iso) {
  return iso ? new Date(iso).toLocaleString() : '';
}

// 'pkg/Suite/case' -> 'Suite.case'
// Splits an arguments line like a shell would for simple cases: whitespace
// separates, and single or double quotes keep spaces inside one argument.
export function splitArgs(line) {
  const args = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(line)) !== null) args.push(m[1] ?? m[2] ?? m[3]);
  return args;
}

function shortKey(key) {
  const [, suite, testCase] = key.split('/');
  return testCase ? `${suite}.${testCase}` : key;
}
