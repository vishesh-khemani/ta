import { TEMPLATES } from './model.js?v=4';

const CM_MODES = {
  javascript: 'text/javascript',
  typescript: 'text/typescript',
  python:     'text/x-python',
  java:       'text/x-java',
  cpp:        'text/x-c++src',
  rust:       'text/x-rustsrc',
  swift:      'text/plain',
  ruby:       'text/x-ruby',
  perl:       'text/x-perl',
  php:        'text/x-php',
  lua:        'text/x-lua',
  scheme:     'text/x-scheme',
  toyscript:  'text/plain',
  mips:       'text/plain',
  legv8:      'text/plain',
  armcortexm: 'text/plain',
};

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

    this._editor = CodeMirror.fromTextArea(document.getElementById('code-input'), {
      lineNumbers:       true,
      mode:              CM_MODES['java'],
      indentUnit:        2,
      tabSize:           2,
      indentWithTabs:    false,
      lineWrapping:      false,
      matchBrackets:     true,
      autoCloseBrackets: true,
      extraKeys:         { 'Ctrl-Space': 'autocomplete', 'Shift-Enter': () => this._runBtn.click() },
      hintOptions: {
        hint: (cm, options) => {
          const fn = this._languageSelect.value === 'javascript'
            ? CodeMirror.hint.javascript
            : CodeMirror.hint.anyword;
          return fn(cm, options);
        },
        completeSingle: false,
      },
    });

    this._languageSelect.addEventListener('change', () => this._updateMode());
    this._initResize();
  }

  _initResize() {
    const wrapper = this._editor.getWrapperElement();
    const handle = document.createElement('div');
    handle.className = 'editor-resize-handle';
    wrapper.appendChild(handle);

    let startX, startY, startW, startH;
    handle.addEventListener('mousedown', e => {
      e.preventDefault();
      startX = e.clientX;
      startY = e.clientY;
      startW = wrapper.offsetWidth;
      startH = wrapper.offsetHeight;
      const onMove = e => {
        const w = Math.max(300, startW + e.clientX - startX);
        const h = Math.max(100, startH + e.clientY - startY);
        this._editor.setSize(w, h);
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  _updateMode() {
    const lang = this._languageSelect.value;
    this._seedTemplate(lang);
    this._editor.setOption('mode', CM_MODES[lang] ?? 'text/plain');
    const hideArgsStdin = NO_ARGS_STDIN_LANGUAGES.has(lang);
    this._argsField.classList.toggle('hidden', hideArgsStdin);
    this._stdinField.classList.toggle('hidden', hideArgsStdin);
  }

  // Start Java/C++ from a skeleton when the editor is empty. An untouched
  // skeleton is swapped (or cleared) when switching to another language.
  _seedTemplate(lang) {
    const code = this._editor.getValue();
    if (code.trim() && !Object.values(TEMPLATES).includes(code)) return;
    const template = TEMPLATES[lang] ?? '';
    this._editor.setValue(template);
    const lines = template.split('\n');
    const line = lines.findIndex(l => l && !l.trim());
    if (line !== -1) this._editor.setCursor({ line, ch: lines[line].length });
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
    this._editor.refresh();
    const contentH = this._editor.getScrollInfo().height;
    const maxH     = Math.round(window.innerHeight * 0.6);
    this._editor.setSize(null, Math.max(100, Math.min(contentH, maxH)));
  }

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
