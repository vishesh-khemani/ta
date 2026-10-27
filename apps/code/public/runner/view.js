import { CodeEditor } from '/codeEditor.js';

const NO_INPUT_LANGUAGES = new Set(['mips', 'legv8', 'armcortexm', 'toyscript']);

export class RunnerView {
  constructor() {
    this._languageSelect = document.getElementById('language-select');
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
      resizable: true,
    });

    this._languageSelect.addEventListener('change', () => this._updateMode());
    document.getElementById('add-file-btn').addEventListener('click', () => this._addFile());
  }

  _updateMode() {
    const lang = this._languageSelect.value;
    this._editor.setLanguage(lang);
    const hideInputs = NO_INPUT_LANGUAGES.has(lang);
    this._argsField.classList.toggle('hidden', hideInputs);
    this._stdinField.classList.toggle('hidden', hideInputs);
    this._filesField.classList.toggle('hidden', hideInputs);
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

  showOutput(output, exitCode, stdinUsed = '') {
    this._outputPanel.classList.remove('hidden');
    this._outputText.textContent = output;
    const success = exitCode === 0;
    this._exitBadge.textContent = `Exit ${exitCode}`;
    this._exitBadge.className = 'exit-badge ' + (success ? 'exit-success' : 'exit-failure');
    this._showStdinUsed(stdinUsed);
  }

  showError(message, stdinUsed = '') {
    this._outputPanel.classList.remove('hidden');
    this._outputText.textContent = message;
    this._exitBadge.textContent = 'Error';
    this._exitBadge.className = 'exit-badge exit-failure';
    this._showStdinUsed(stdinUsed);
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
