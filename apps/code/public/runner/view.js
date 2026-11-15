import { CodeEditor } from '/codeEditor.js';

const INPUTS_OPEN_KEY = 'runner.inputsOpen';

const NO_INPUT_LANGUAGES = new Set(['mips', 'legv8', 'armcortexm', 'toyscript']);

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
    this._userInfo       = document.getElementById('user-info');
    this._userAvatar     = document.getElementById('user-avatar');
    this._userBadge      = document.getElementById('user-badge');
    this._adminBadge     = document.getElementById('admin-badge');
    this._syncHint       = document.getElementById('sync-hint');

    this._editor = new CodeEditor(document.getElementById('code-input'), {
      language:  'java',
      onRun:     () => this._runBtn.click(),
      resizable:   true,
      plainToggle: true,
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
    this._editor.setLanguage(lang);
    const hideInputs = NO_INPUT_LANGUAGES.has(lang);
    this._argsField.classList.toggle('hidden', hideInputs);
    this._stdinField.classList.toggle('hidden', hideInputs);
    this._filesField.classList.toggle('hidden', hideInputs);
    this._inputsSection.classList.toggle('hidden', hideInputs);
    const labels = STREAM_LABELS[lang] ?? STREAM_LABELS.default;
    this._stdoutLabel.textContent = labels.stdout;
    this._stderrLabel.textContent = labels.stderr;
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
  getCode()     { return this._editor.getValue(); }
  setCode(value) {
    this._editor.setValue(value);
    this._editor.fitToContent(Math.round(window.innerHeight * 0.6));
  }

  onCodeChange(fn) { this._editor.onChange(fn); }
  showSyncHint()   { this._syncHint.classList.remove('hidden'); }

  setLoading(loading) {
    this._runBtn.disabled = loading;
    this._runBtn.textContent = loading ? 'Running…' : 'Run';
  }

  showOutput(stdout, stderr, exitCode, stdinUsed = '', files = []) {
    this._outputPanel.classList.remove('hidden');
    this._outputText.textContent = stdout;
    this._stderrText.textContent = stderr;
    const success = exitCode === 0;
    this._exitBadge.textContent = `Exit ${exitCode}`;
    this._exitBadge.className = 'exit-badge ' + (success ? 'exit-success' : 'exit-failure');
    this._showStdinUsed(stdinUsed);
    this._setWorkdirFiles(files);
  }

  showError(message, stdinUsed = '') {
    this._outputPanel.classList.remove('hidden');
    this._outputText.textContent = '';
    this._stderrText.textContent = message;
    this._exitBadge.textContent = 'Error';
    this._exitBadge.className = 'exit-badge exit-failure';
    this._showStdinUsed(stdinUsed);
    this._setWorkdirFiles([]);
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
