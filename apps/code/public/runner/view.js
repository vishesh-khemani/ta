import { CodeEditor } from '/codeEditor.js';

const NO_ARGS_STDIN_LANGUAGES = new Set(['mips', 'legv8', 'armcortexm', 'toyscript']);

export class RunnerView {
  constructor() {
    this._languageSelect = document.getElementById('language-select');
    this._argsField      = document.getElementById('args-field');
    this._argsInput      = document.getElementById('args-input');
    this._stdinField     = document.getElementById('stdin-field');
    this._stdinInput     = document.getElementById('stdin-input');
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
  }

  _updateMode() {
    const lang = this._languageSelect.value;
    this._editor.setLanguage(lang);
    const hideArgsStdin = NO_ARGS_STDIN_LANGUAGES.has(lang);
    this._argsField.classList.toggle('hidden', hideArgsStdin);
    this._stdinField.classList.toggle('hidden', hideArgsStdin);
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
