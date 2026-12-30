import { WorkspaceModel } from './model.js';
import { WorkspaceView } from './view.js';
import { diffLines } from '/lineDiff.js';
import { makeWorkspaceClipboard, recordPageCopies } from './clipboard.js';
import { ActivityTracker } from './activity.js';

const AUTORUN_KEY = 'hw.workspace.autorun';
const SOLUTION_KEY = 'hw.workspace.showSolution';
const DIFF_DEBOUNCE_MS = 150;
const ACTIVITY_FLUSH_MS = 60 * 1000;
// Timed assignments: autosave this often while there are unsaved edits, and
// once more just before time runs out.
const TIMED_AUTOSAVE_MS = 30 * 1000;
const FINAL_SAVE_MS = 10 * 1000;

function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const pad = n => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function readAutorun() {
  try { return localStorage.getItem(AUTORUN_KEY) === '1'; } catch { return false; }
}

function writeAutorun(on) {
  try { localStorage.setItem(AUTORUN_KEY, on ? '1' : '0'); } catch { /* private mode */ }
}

// Shown by default once the solution is open.
function readShowSolution() {
  try { return localStorage.getItem(SOLUTION_KEY) !== '0'; } catch { return true; }
}

function writeShowSolution(on) {
  try { localStorage.setItem(SOLUTION_KEY, on ? '1' : '0'); } catch { /* private mode */ }
}

class WorkspaceController {
  constructor(assignmentId, user) {
    this._assignmentId = assignmentId;
    this._user = user;
    this._model = new WorkspaceModel(assignmentId, user);
    this._view = new WorkspaceView();
    this._status = null;
    this._editable = new Set();
    this._file = null; // { path, saved, current, editable }
    this._running = false;
    this._runningProgram = false;
    this._showSolution = readShowSolution();
    this._comments = []; // posted PR review comments
    this._diffBase = 'HEAD'; // 'HEAD' (follows new commits), '' (off) or a commit sha
    this._baseFiles = new Map(); // `${sha}\0${path}` -> base-file response; commits don't change
    this._diffTimer = null;
    this._activity = null; // ActivityTracker, in the student's own writable workspace
  }

  async init() {
    this._model.getMe().then(user => this._view.renderUser(user)).catch(() => {});
    window.addEventListener('beforeunload', e => {
      if (this._isDirty()) e.preventDefault();
    });
    try {
      await this._loadStatus();
    } catch (err) {
      this._view.renderMessage(err.message, { error: true });
      return;
    }
    const timed = this._status.timed;
    if (timed && !timed.startedAt && !this._status.asAdmin) {
      this._view.renderTimedGate(timed, async () => {
        await this._model.start();
        location.reload();
      });
      // Show Start once it opens, without a manual reload.
      if (timed.phase === 'not_open') {
        const wait = Date.parse(timed.opensAt) - Date.now();
        if (wait < 24 * 60 * 60 * 1000) setTimeout(() => location.reload(), Math.max(wait, 0) + 1000);
      }
      return;
    }
    if (!this._status.cloned) {
      this._view.renderNotCloned({ asAdmin: this._status.asAdmin }, async () => {
        await this._model.clone();
        await this._loadStatus();
        await this._openWorkspace();
      });
      return;
    }
    await this._openWorkspace();
  }

  async _loadStatus() {
    this._status = await this._model.getStatus();
    this._editable = new Set(this._status.editableFiles);
    this._view.renderRepoName(this._status.asAdmin ? `${this._status.repo} — viewing as admin` : this._status.repo, this._status.repoUrl);
  }

  async _openWorkspace() {
    this._view.renderWorkspace({
      autorun: readAutorun(),
      onAutorunChange: writeAutorun,
      solutionAvailable: this._status.solutionAvailable,
      showSolution: this._showSolution,
      onShowSolutionChange: on => this._onShowSolutionChange(on),
      onDiffBaseChange: value => this._onDiffBaseChange(value),
      onOpenFile: path => this._openFile(path),
      onEdit: value => this._onEdit(value),
      onEditStats: edit => this._file?.editable && this._activity?.edit(this._file.path, edit),
      onSave: () => this._save(),
      onDiscard: () => this._discard(),
      onPopOut: path => this._popOut(path),
      onPopOutSolution: () => this._file && this._popOut(this._file.path, { solution: true }),
      onRunTests: () => this._runTests(),
      onRunProgram: () => this._runProgram(),
      onPull: () => this._pull(),
      onCommit: () => this._commit(),
    });
    this._view.setSolutionVisible(this._status.solutionAvailable && this._showSolution);
    if (this._status.writable && !this._status.asAdmin) this._watchEdits();
    if (this._status.timed && !this._status.asAdmin) this._watchTime();
    this._view.setMainClasses(this._status.mainClasses ?? []);
    if (this._status.asAdmin) {
      this._view.showNotice(`You're viewing ${this._status.githubUser}'s workspace as an admin. It's read-only, and your test runs aren't saved to their history.`);
    } else if (this._status.editableFiles.length === 0 && !this._status.locked) {
      this._view.showNotice('Your instructor hasn\'t marked any files as editable yet. You can still browse files and run the tests.');
    }
    await this._loadCommits();
    await this._refreshTree();
    this._renderSync();
    const { latest } = await this._model.getTests();
    this._view.renderFeedback(latest && this._runFromLatest(latest));
    this._loadGraderFeedback();
    const first = this._status.editableFiles[0];
    if (first) await this._openFile(first);
  }

  // Pasting is allowed only for text copied inside the workspace, and edit
  // counts are reported for graders (see activity.js).
  _watchEdits() {
    this._activity = new ActivityTracker();
    setInterval(() => this._flushActivity(), ACTIVITY_FLUSH_MS);
    window.addEventListener('pagehide', () => {
      if (!this._activity.pending) return;
      const body = JSON.stringify(this._activity.payload(this._activity.take()));
      navigator.sendBeacon?.(this._model.activityUrl(), new Blob([body], { type: 'application/json' }));
    });
    this._view.showActivityNote();
    const clipboard = makeWorkspaceClipboard(this._assignmentId);
    recordPageCopies(clipboard, { ignore: '#solution-pane' });
    this._view.setPasteGuard({
      isAllowed: text => clipboard.isAllowed(text),
      onCopy: text => clipboard.record(text),
      onBlocked: info => this._onPasteBlocked(info),
    });
  }

  // The countdown, autosaves, and the end of a timed attempt. The time left
  // comes from the server, so the student's own clock doesn't matter.
  _watchTime() {
    const timed = this._status.timed;
    if (timed.phase === 'ended') return this._showTimeUp();
    const endsAt = performance.now() + timed.remainingMs;
    this._view.showSubmitNow(() => this._submitNow());
    let finalSaved = false;
    const tick = async () => {
      const left = endsAt - performance.now();
      const level = left <= 2 * 60 * 1000 ? 'urgent' : left <= 10 * 60 * 1000 ? 'warn' : '';
      this._view.renderTimer(`${formatRemaining(left)} left`, level);
      if (left <= FINAL_SAVE_MS && !finalSaved) {
        finalSaved = true;
        await this._save({ autorun: false });
      }
      if (left <= 0) {
        clearInterval(this._timerTick);
        clearInterval(this._autosave);
        await this._save({ autorun: false });
        location.reload();
      }
    };
    this._timerTick = setInterval(tick, 1000);
    this._autosave = setInterval(() => { if (this._isDirty()) this._save({ autorun: false }); }, TIMED_AUTOSAVE_MS);
    tick();
  }

  async _submitNow() {
    if (!(await this._save({ autorun: false }))) return;
    try {
      await this._model.submit();
      location.reload();
    } catch (err) {
      this._view.showNotice(`Couldn't submit: ${err.message}`, { error: true });
    }
  }

  // After the end: say whether the work is committed yet, checking until it is.
  _showTimeUp() {
    const { submittedAt, submitSha } = this._status.timed;
    this._view.renderTimer(null);
    if (submittedAt) {
      const at = new Date(submittedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      this._view.showNotice(`Time is up. Your work was submitted at ${at}${submitSha ? ` (commit ${submitSha.slice(0, 7)})` : ''}.`);
      return;
    }
    this._view.showNotice('Time is up. Your saved work is being committed…');
    setTimeout(async () => {
      try {
        await this._loadStatus();
      } catch { /* try again next time */ }
      this._showTimeUp();
    }, 10 * 1000);
  }

  // Sends the counts so far; on failure they're kept for the next try.
  async _flushActivity() {
    if (!this._activity?.pending) return;
    const rows = this._activity.take();
    try {
      await this._model.postActivity(this._activity.payload(rows));
    } catch {
      this._activity.putBack(rows);
    }
  }

  _onPasteBlocked({ chars, lines }) {
    if (this._file) this._activity?.blocked(this._file.path, { chars });
    const size = lines > 1 ? `${lines} lines` : `${chars} characters`;
    this._view.showNotice(`Pasting from outside the workspace is turned off for this course (${size} not pasted). You can paste text you copied inside the workspace.`, { error: true });
  }

  _runFromLatest(latest) {
    return {
      results: latest.results,
      ranAt: `Last run ${latest.ran_at} UTC`,
      delta: { passed: latest.passed, total: latest.total, previousPassed: null },
    };
  }

  async _refreshTree() {
    const { tree } = await this._model.getTree();
    let modified = new Set((this._status.changes ?? []).map(c => c.path));
    let title = 'Changed since last commit';
    // Against the latest commit that is just the uncommitted changes.
    if (this._diffBase && this._diffBase !== 'HEAD') {
      try {
        modified = new Set((await this._model.getDiff(this._diffBase)).files);
        title = `Changed since ${this._diffBase.slice(0, 7)}`;
      } catch { /* keep the uncommitted changes */ }
    }
    this._view.renderTree(tree, this._editable, modified, title);
    if (this._file) this._view.setActiveFile(this._file.path);
  }

  // Fills "Compare with". Without history the latest commit is still offered.
  async _loadCommits() {
    try {
      const { commits } = await this._model.getCommits();
      this._diffBase = this._view.setCommits(commits, this._diffBase);
    } catch { /* keep the options there are */ }
  }

  // The commit sha to compare with, or '' for none.
  _baseSha() {
    return this._diffBase === 'HEAD' ? (this._status.headSha ?? '') : this._diffBase;
  }

  async _onDiffBaseChange(value) {
    this._diffBase = value;
    await this._refreshTree();
    await this._loadBase();
  }

  // Fetches the open file as it was at the compared commit, then marks the changes.
  async _loadBase() {
    if (!this._file) return;
    const { path } = this._file;
    const sha = this._baseSha();
    this._file.base = undefined;
    if (sha && this._file.text) {
      const key = `${sha}\0${path}`;
      try {
        if (!this._baseFiles.has(key)) this._baseFiles.set(key, await this._model.getBaseFile(sha, path));
      } catch { /* no marks */ }
      if (this._file?.path !== path || this._baseSha() !== sha) return;
      const data = this._baseFiles.get(key);
      this._file.base = typeof data?.content === 'string' ? data.content : data?.missing ? null : undefined;
      this._file.baseLabel = this._diffBase === 'HEAD' ? 'last commit' : sha.slice(0, 7);
    }
    this._renderDiff();
  }

  _renderDiff() {
    clearTimeout(this._diffTimer);
    const file = this._file;
    if (!file || file.base === undefined) return this._view.renderDiff(null);
    const diff = diffLines(file.base, file.current);
    this._view.renderDiff({ ...diff, label: file.baseLabel, missing: file.base === null });
  }

  _renderSync() {
    this._view.renderSyncStatus({
      writable: this._status.writable,
      locked: this._status.locked,
      asAdmin: this._status.asAdmin,
      changes: (this._status.changes ?? []).length,
      behind: this._status.behind,
      editableCount: this._status.editableFiles.length,
      timeUp: this._status.timed?.phase === 'ended',
    });
  }

  _isDirty() {
    return !!this._file && this._file.editable && this._file.current !== this._file.saved;
  }

  async _openFile(path) {
    if (this._file?.path === path) return;
    // Switching files saves the current one rather than asking.
    if (this._isDirty() && !(await this._save({ autorun: false }))) return;
    try {
      const data = await this._model.getFile(path);
      const editable = !!data.editable && typeof data.content === 'string';
      const text = typeof data.content === 'string';
      this._file = { path, saved: data.content ?? '', current: data.content ?? '', editable, text, base: undefined };
      this._view.setActiveFile(path);
      this._view.selectMainClass(path);
      this._view.renderFile(path, data, { editable, writable: !this._status.locked, asAdmin: this._status.asAdmin });
      this._view.renderDirty(false);
      this._renderInlineComments();
    } catch (err) {
      this._view.showNotice(err.message, { error: true });
      return;
    }
    await this._loadBase();
    await this._loadSolution();
  }

  async _loadGraderFeedback() {
    this._view.renderGraderFeedback(null);
    try {
      const data = await this._model.getFeedback();
      this._comments = data.comments;
      this._view.renderGraderFeedback(data, c => this._jumpToComment(c));
      this._renderInlineComments();
    } catch (err) {
      this._view.renderGraderFeedback({ error: `Couldn't load feedback: ${err.message}` });
    }
  }

  _renderInlineComments() {
    if (!this._file) return;
    this._view.renderInlineComments(this._comments.filter(c => c.path === this._file.path));
  }

  async _jumpToComment(comment) {
    await this._openFile(comment.path);
    if (this._file?.path === comment.path && comment.line) this._view.scrollToLine(comment.line);
  }

  // A read-only viewer of the saved file (or the solution's copy) in its own
  // window, e.g. to keep a test or the solution in view on another screen.
  _popOut(path, { solution = false } = {}) {
    const params = new URLSearchParams({ assignment: String(this._assignmentId), path });
    if (this._user) params.set('user', this._user);
    if (solution) params.set('source', 'solution');
    window.open(`/workspace/file/?${params}`, '_blank', 'popup,width=820,height=900');
    if (!solution && this._isDirty()) {
      this._view.showNotice('The new window shows the last saved version of this file. Save to update it.');
    }
  }

  _onShowSolutionChange(on) {
    this._showSolution = on;
    writeShowSolution(on);
    this._view.setSolutionVisible(on);
    this._loadSolution();
  }

  async _loadSolution() {
    if (!this._status.solutionAvailable || !this._showSolution || !this._file) return;
    const { path } = this._file;
    this._view.renderSolution(path, null);
    let data;
    try {
      data = await this._model.getSolutionFile(path);
    } catch (err) {
      data = { error: `Couldn't load the solution: ${err.message}` };
    }
    if (this._file?.path === path) this._view.renderSolution(path, data);
  }

  _onEdit(value) {
    if (!this._file?.editable) return;
    this._file.current = value;
    this._view.renderDirty(this._isDirty());
    clearTimeout(this._diffTimer);
    this._diffTimer = setTimeout(() => this._renderDiff(), DIFF_DEBOUNCE_MS);
  }

  // Returns true when there was nothing to save or the save succeeded.
  async _save({ autorun = readAutorun() } = {}) {
    if (!this._isDirty()) return true;
    const { path, current } = this._file;
    this._view.renderBusy('save', true);
    try {
      // The server checks each save against the edits reported before it.
      await this._flushActivity();
      await this._model.saveFile(path, current);
      if (this._file?.path === path) this._file.saved = current;
      this._view.showNotice('');
      await this._refreshStatus();
    } catch (err) {
      this._view.showNotice(`Couldn't save: ${err.message}`, { error: true });
      return false;
    } finally {
      this._view.renderBusy('save', false);
      this._view.renderDirty(this._isDirty());
    }
    if (autorun) this._runTests();
    return true;
  }

  // Saving can add or remove a main method, so the run list follows too.
  async _refreshStatus() {
    await this._loadStatus();
    this._renderSync();
    this._view.setMainClasses(this._status.mainClasses ?? [], this._file?.path);
    await this._refreshTree();
  }

  async _discard() {
    if (!this._file?.editable) return;
    const { path } = this._file;
    try {
      await this._model.discard(path);
      this._file = null;
      await this._refreshStatus();
      await this._openFile(path);
    } catch (err) {
      this._view.showNotice(err.message, { error: true });
    }
  }

  async _runTests() {
    if (this._running) return;
    if (!(await this._save({ autorun: false }))) return;
    this._running = true;
    this._view.renderBusy('run', true);
    this._view.renderFeedback(null, { running: true });
    try {
      const { results, delta } = await this._model.runTests();
      this._view.renderFeedback({ results, delta, ranAt: `Ran at ${new Date().toLocaleTimeString()}` });
    } catch (err) {
      this._view.renderFeedback(null);
      this._view.showNotice(`Couldn't run tests: ${err.message}`, { error: true });
    } finally {
      this._running = false;
      this._view.renderBusy('run', false);
    }
  }

  async _runProgram() {
    if (this._runningProgram) return;
    if (!(await this._save({ autorun: false }))) return;
    this._runningProgram = true;
    this._view.renderBusy('runMain', true);
    this._view.renderProgramOutput(null, { running: true });
    try {
      const { path, args, stdin } = this._view.programInput();
      this._view.renderProgramOutput(await this._model.runProgram(path, args, stdin));
    } catch (err) {
      this._view.renderProgramOutput(null, { error: `Couldn't run the program: ${err.message}` });
    } finally {
      this._runningProgram = false;
      this._view.renderBusy('runMain', false);
    }
  }

  async _pull() {
    if (!(await this._save({ autorun: false }))) return;
    this._view.renderBusy('pull', true);
    try {
      await this._model.pull();
      this._view.showNotice('');
      await this._reloadAfterSync();
    } catch (err) {
      const files = err.data?.conflicts?.length ? `\nConflicting files: ${err.data.conflicts.join(', ')}` : '';
      this._view.showNotice(`${err.message}${files}`, { error: true });
    } finally {
      this._view.renderBusy('pull', false);
      this._renderSync();
    }
  }

  async _commit() {
    if (!(await this._save({ autorun: false }))) return;
    await this._refreshStatus();
    const files = (this._status.changes ?? []).map(c => c.path).filter(p => this._editable.has(p));
    if (files.length === 0) {
      this._view.showNotice('Nothing to commit.');
      return;
    }
    const message = await this._view.askCommitMessage(files);
    if (!message) return;
    this._view.renderBusy('commit', true);
    try {
      const { sha } = await this._model.commit(message);
      this._view.showNotice(`Pushed ${sha.slice(0, 7)} to GitHub.`);
      await this._reloadAfterSync();
    } catch (err) {
      const files = err.data?.conflicts?.length ? `\nConflicting files: ${err.data.conflicts.join(', ')}` : '';
      this._view.showNotice(`Couldn't commit: ${err.message}${files}`, { error: true });
    } finally {
      this._view.renderBusy('commit', false);
      this._renderSync();
    }
  }

  // After a pull or commit the open file may have changed on disk.
  async _reloadAfterSync() {
    const path = this._file?.path;
    this._file = null;
    await this._loadCommits();
    await this._refreshStatus();
    if (path) await this._openFile(path);
  }
}

const params = new URLSearchParams(location.search);
const assignmentId = parseInt(params.get('assignment'), 10);
const controller = new WorkspaceController(assignmentId, params.get('user'));
if (Number.isFinite(assignmentId)) {
  controller.init();
} else {
  new WorkspaceView().renderMessage('No assignment selected.', { error: true });
}
