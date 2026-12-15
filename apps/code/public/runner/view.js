import { CodeEditor } from '/codeEditor.js';

const INPUTS_OPEN_KEY = 'runner.inputsOpen';

const NO_INPUT_LANGUAGES = new Set(['mips', 'legv8', 'armcortexm', 'toyscript']);

// Languages whose programs can span several source files, shown as editor tabs.
// `entry` names the tab holding main (Java names it after the class, below);
// `newName` is the default for an added file.
const MULTI_FILE = {
  java: { entry: 'Main.java', newName: ['Helper', '.java'] },
  cpp:  { entry: 'code.cpp',  newName: ['helper', '.h'] },
  c:    { entry: 'code.c',    newName: ['helper', '.h'] },
};
const JAVA_CLASS_RE = /(?:class|record|interface|enum)\s+(\w+)/;

// Java programs see the streams as System.out/System.err; others get the generic names.
const STREAM_LABELS = {
  java:    { stdout: 'System.out', stderr: 'System.err' },
  default: { stdout: 'stdout',     stderr: 'stderr' },
};

export class RunnerView {
  constructor() {
    this._languageSelect = document.getElementById('language-select');
    this._inputsSection  = document.getElementById('inputs-section');
    this._argsField      = document.getElementById('args-field');
    this._argsInput      = document.getElementById('args-input');
    this._stdinField     = document.getElementById('stdin-field');
    this._stdinInput     = document.getElementById('stdin-input');
    this._filesField     = document.getElementById('files-field');
    this._fileList       = document.getElementById('file-list');
    this._runBtn         = document.getElementById('run-btn');
    this._outputPanel    = document.getElementById('output-panel');
    this._exitBadge      = document.getElementById('exit-badge');
    this._outputText     = document.getElementById('output-text');
    this._stderrText     = document.getElementById('stderr-text');
    this._stdoutLabel    = document.getElementById('stdout-label');
    this._stderrLabel    = document.getElementById('stderr-label');
    this._viewFileInput  = document.getElementById('view-file-input');
    this._viewFileText   = document.getElementById('view-file-text');
    this._workdirList    = document.getElementById('workdir-files');
    this._workdirHint    = document.getElementById('workdir-files-hint');
    this._workdirFiles   = [];
    this._stdinUsedBlock = document.getElementById('stdin-used-block');
    this._stdinUsedText  = document.getElementById('stdin-used-text');
    this._commandsBlock  = document.getElementById('commands-block');
    this._commandsText   = document.getElementById('commands-text');
    this._userInfo       = document.getElementById('user-info');
    this._userAvatar     = document.getElementById('user-avatar');
    this._userBadge      = document.getElementById('user-badge');
    this._adminBadge     = document.getElementById('admin-badge');
    this._syncHint       = document.getElementById('sync-hint');
    this._sourceTabs     = document.getElementById('source-tabs');
    // Source files for multi-file languages: index 0 is the entry file (the
    // editor's code); the rest are extra sources. Only the active tab's content
    // lives in the editor; the others are kept here.
    this._tabs           = [{ name: null, content: '' }];
    this._active         = 0;
    this._switching      = false;

    this._editor = new CodeEditor(document.getElementById('code-input'), {
      language:  'java',
      onRun:     () => this._runBtn.click(),
      resizable:   true,
      plainToggle: true,
    });
    // Keep the tabs directly above the editor, below its plain-text toggle.
    document.getElementById('code-input').before(this._sourceTabs);
    this._editor.onChange(() => {
      if (this._active === 0 && !this._switching) this._updateEntryLabel();
    });

    this._languageSelect.addEventListener('change', () => this._updateMode());
    document.getElementById('add-file-btn').addEventListener('click', () => this._addFile());
    this._initInputsToggle();
    this._viewFileInput.addEventListener('input', () => this._showWorkdirFile());
  }

  // The inputs section starts collapsed; remembers whether the viewer opened it.
  // Storage may be unavailable.
  _initInputsToggle() {
    try {
      if (localStorage.getItem(INPUTS_OPEN_KEY) === 'true') this._inputsSection.open = true;
    } catch {}
    this._inputsSection.addEventListener('toggle', () => {
      try { localStorage.setItem(INPUTS_OPEN_KEY, String(this._inputsSection.open)); } catch {}
    });
  }

  _updateMode() {
    const lang = this._languageSelect.value;
    this._selectTab(0);
    this._editor.setLanguage(lang);
    this._sourceTabs.classList.toggle('hidden', !MULTI_FILE[lang]);
    this._renderTabs();
    const hideInputs = NO_INPUT_LANGUAGES.has(lang);
    this._argsField.classList.toggle('hidden', hideInputs);
    this._stdinField.classList.toggle('hidden', hideInputs);
    this._filesField.classList.toggle('hidden', hideInputs);
    this._inputsSection.classList.toggle('hidden', hideInputs);
    const labels = STREAM_LABELS[lang] ?? STREAM_LABELS.default;
    this._stdoutLabel.textContent = labels.stdout;
    this._stderrLabel.textContent = labels.stderr;
  }

  // Saves the editor's content into the active tab.
  _flush() {
    this._tabs[this._active].content = this._editor.getValue();
  }

  _selectTab(index) {
    if (index === this._active) return;
    this._flush();
    this._active = index;
    this._switching = true;
    try { this._editor.load(this._tabs[index].content); }
    finally { this._switching = false; }
    this._renderTabs();
  }

  _entryLabel() {
    const multi = MULTI_FILE[this.getLanguage()];
    if (this.getLanguage() !== 'java') return multi?.entry ?? '';
    const match = this.getCode().match(JAVA_CLASS_RE);
    return match ? `${match[1]}.java` : multi.entry;
  }

  _updateEntryLabel() {
    const tab = this._sourceTabs.querySelector('.source-tab-entry');
    if (tab) tab.textContent = this._entryLabel();
  }

  _uniqueSourceName() {
    const [base, ext] = MULTI_FILE[this.getLanguage()].newName;
    const taken = new Set(this._tabs.map(t => t.name));
    for (let i = 1; ; i++) {
      const name = `${base}${i === 1 ? '' : i}${ext}`;
      if (!taken.has(name)) return name;
    }
  }

  _addSource() {
    this._tabs.push({ name: this._uniqueSourceName(), content: '' });
    this._selectTab(this._tabs.length - 1);
    const input = this._sourceTabs.querySelector('.source-tab-name');
    input?.focus();
    input?.select();
  }

  _removeSource(index) {
    if (this._active === index) this._selectTab(0);
    this._tabs.splice(index, 1);
    if (this._active > index) this._active--;
    this._renderTabs();
  }

  // The entry tab, one tab per extra source (the active one's name is editable),
  // and a button that adds a file.
  _renderTabs() {
    if (!MULTI_FILE[this.getLanguage()]) {
      this._sourceTabs.replaceChildren();
      return;
    }
    const tabs = this._tabs.map((tab, i) => {
      const active = i === this._active;
      const wrap = document.createElement('div');
      wrap.className = 'source-tab' + (active ? ' active' : '');
      if (i === 0) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'source-tab-label source-tab-entry';
        btn.textContent = this._entryLabel();
        btn.title = 'Entry file (has main)';
        btn.setAttribute('aria-pressed', String(active));
        btn.addEventListener('click', () => this._selectTab(0));
        wrap.append(btn);
        return wrap;
      }
      if (active) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'source-tab-name';
        input.value = tab.name;
        input.spellcheck = false;
        input.setAttribute('aria-label', 'Source file name');
        input.size = Math.max(8, tab.name.length);
        input.addEventListener('input', () => {
          tab.name = input.value.trim();
          input.size = Math.max(8, input.value.length);
        });
        wrap.append(input);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'source-tab-label';
        btn.textContent = tab.name || '(unnamed)';
        btn.setAttribute('aria-pressed', 'false');
        btn.addEventListener('click', () => this._selectTab(i));
        wrap.append(btn);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'source-tab-remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${tab.name || 'file'}`);
      remove.addEventListener('click', () => this._removeSource(i));
      wrap.append(remove);
      return wrap;
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'source-tab-add';
    add.textContent = '+';
    add.setAttribute('aria-label', 'Add source file');
    add.title = 'Add source file';
    add.addEventListener('click', () => this._addSource());
    this._sourceTabs.replaceChildren(...tabs, add);
  }

  // Extra source files compiled with the entry file; blank names are skipped.
  getSources() {
    if (this._sourceTabs.classList.contains('hidden')) return [];
    this._flush();
    return this._tabs.slice(1)
      .filter(t => t.name)
      .map(t => ({ name: t.name, content: t.content }));
  }

  // Replaces the extra source tabs (e.g. from ?sources=); the entry file stays active.
  setSources(sources) {
    this._selectTab(0);
    this._tabs = [this._tabs[0], ...sources.map(s => ({ name: s.name, content: s.content }))];
    this._renderTabs();
  }

  // One editable file (name + contents) written into the program's working directory.
  _addFile() {
    const entry = document.createElement('div');
    entry.className = 'file-entry';
    const header = document.createElement('div');
    header.className = 'file-entry-header';
    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'file-name-input';
    name.placeholder = 'e.g. scores.txt';
    name.spellcheck = false;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn-secondary';
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => entry.remove());
    const content = document.createElement('textarea');
    content.className = 'file-content-input';
    content.rows = 4;
    content.placeholder = 'File contents';
    content.spellcheck = false;
    header.append(name, remove);
    entry.append(header, content);
    this._fileList.append(entry);
    name.focus();
  }

  populateLanguages(languages) {
    this._languageSelect.innerHTML = '';
    for (const { value, label } of languages) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      this._languageSelect.append(opt);
    }
    this._updateMode();
  }

  getArgs() {
    if (this._argsField.classList.contains('hidden')) return [];
    return this._argsInput.value.trim().split(/\s+/).filter(Boolean);
  }
  getStdin() {
    return this._stdinField.classList.contains('hidden') ? '' : this._stdinInput.value;
  }
  // Entries with a blank name are skipped.
  getFiles() {
    if (this._filesField.classList.contains('hidden')) return [];
    return [...this._fileList.querySelectorAll('.file-entry')]
      .map(e => ({
        name:    e.querySelector('.file-name-input').value.trim(),
        content: e.querySelector('.file-content-input').value,
      }))
      .filter(f => f.name);
  }

  getLanguage() { return this._languageSelect.value; }
  setLanguage(value) {
    this._languageSelect.value = value;
    this._updateMode();
  }
  // The entry file's code, whichever tab is showing.
  getCode() {
    return this._active === 0 ? this._editor.getValue() : this._tabs[0].content;
  }
  setCode(value) {
    this._selectTab(0);
    this._editor.setValue(value);
    this._editor.fitToContent(Math.round(window.innerHeight * 0.6));
  }

  // Fires only for edits to the entry file, not other tabs or tab switches.
  onCodeChange(fn) {
    this._editor.onChange(value => {
      if (this._active === 0 && !this._switching) fn(value);
    });
  }
  showSyncHint()   { this._syncHint.classList.remove('hidden'); }

  setLoading(loading) {
    this._runBtn.disabled = loading;
    this._runBtn.textContent = loading ? 'Running…' : 'Run';
  }

  showOutput(stdout, stderr, exitCode, stdinUsed = '', files = [], commands = []) {
    this._outputPanel.classList.remove('hidden');
    this._outputText.textContent = stdout;
    this._stderrText.textContent = stderr;
    const success = exitCode === 0;
    this._exitBadge.textContent = `Exit ${exitCode}`;
    this._exitBadge.className = 'exit-badge ' + (success ? 'exit-success' : 'exit-failure');
    this._showStdinUsed(stdinUsed);
    this._setWorkdirFiles(files);
    this._showCommands(commands);
  }

  showError(message, stdinUsed = '') {
    this._outputPanel.classList.remove('hidden');
    this._outputText.textContent = '';
    this._stderrText.textContent = message;
    this._exitBadge.textContent = 'Error';
    this._exitBadge.className = 'exit-badge exit-failure';
    this._showStdinUsed(stdinUsed);
    this._setWorkdirFiles([]);
    this._showCommands([]);
  }

  // Files ([{ name, content, truncated }]) in the program's working directory after the run.
  // The typed file name is kept across runs, so rerunning refreshes the same file.
  _setWorkdirFiles(files) {
    this._workdirFiles = files;
    this._workdirList.replaceChildren(...files.map(f => {
      const opt = document.createElement('option');
      opt.value = f.name;
      return opt;
    }));
    this._workdirHint.replaceChildren();
    if (!files.length) {
      this._workdirHint.textContent = 'No text files in the working directory after the run.';
    } else {
      this._workdirHint.append('After the run: ');
      for (const f of files) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'workdir-chip';
        btn.textContent = f.name;
        btn.addEventListener('click', () => {
          this._viewFileInput.value = f.name;
          this._showWorkdirFile();
        });
        this._workdirHint.append(btn);
      }
    }
    this._showWorkdirFile();
  }

  _showWorkdirFile() {
    const name = this._viewFileInput.value.trim();
    this._viewFileText.classList.toggle('hidden', !name);
    if (!name) return;
    const file = this._workdirFiles.find(f => f.name === name);
    this._viewFileText.classList.toggle('workdir-missing', !file);
    if (!file) {
      this._viewFileText.textContent = `No file named ${name} in the working directory after the run.`;
    } else {
      this._viewFileText.textContent = file.truncated
        ? `${file.content}\n… (only the first 64 KB is shown)`
        : file.content;
    }
  }

  _showStdinUsed(stdinUsed) {
    this._stdinUsedBlock.classList.toggle('hidden', !stdinUsed);
    this._stdinUsedText.textContent = stdinUsed;
  }

  // The compile and run commands, one per line, prompted like a shell.
  _showCommands(commands) {
    this._commandsBlock.classList.toggle('hidden', !commands.length);
    this._commandsText.textContent = commands.map(c => `$ ${c}`).join('\n');
  }

  showUser(user) {
    if (!user) return;
    if (user.github_avatar_url) this._userAvatar.src = user.github_avatar_url;
    else this._userAvatar.remove();
    this._userBadge.textContent = user.github_username ?? user.github_name ?? '';
    if (user.isAdmin) {
      this._adminBadge.classList.remove('hidden');
    }
    this._userInfo.classList.remove('hidden');
  }

  onRun(fn) { this._runBtn.addEventListener('click', fn); }
}
