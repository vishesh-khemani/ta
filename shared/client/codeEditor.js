// CodeMirror 5 code editor shared by the code runner and poll coding answers.
// Pages must load CodeMirror, its mode/hint addons and codeEditor.css first.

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

// The code service requires Java to define a class and C++ to define main, so
// those languages start from a skeleton. The blank indented line is where the
// cursor goes.
export const TEMPLATES = {
  java: [
    'public class Main {',
    '  public static void main(String[] args) {',
    '    ',
    '  }',
    '}',
  ].join('\n'),
  cpp: [
    '#include <iostream>',
    '',
    'int main() {',
    '  ',
    '  return 0;',
    '}',
  ].join('\n'),
};

export class CodeEditor {
  // onRun: called on Shift-Enter. resizable: adds a drag handle (mouse only).
  constructor(textarea, { language = '', onRun = null, resizable = false } = {}) {
    this._language = language;
    this._editor = CodeMirror.fromTextArea(textarea, {
      lineNumbers:       true,
      mode:              CM_MODES[language] ?? 'text/plain',
      indentUnit:        2,
      tabSize:           2,
      indentWithTabs:    false,
      lineWrapping:      false,
      matchBrackets:     true,
      autoCloseBrackets: true,
      extraKeys:         { 'Ctrl-Space': 'autocomplete', 'Shift-Enter': () => onRun?.() },
      hintOptions: {
        hint: (cm, options) => {
          const fn = this._language === 'javascript'
            ? CodeMirror.hint.javascript
            : CodeMirror.hint.anyword;
          return fn(cm, options);
        },
        completeSingle: false,
      },
    });
    if (resizable) this._initResize();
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

  getValue() { return this._editor.getValue(); }
  setValue(value) { this._editor.setValue(value); }

  onChange(fn) { this._editor.on('change', () => fn(this.getValue())); }

  // Switches highlighting. Fills an empty editor with the language's skeleton;
  // an untouched skeleton is swapped (or cleared) for the new language.
  setLanguage(language) {
    this._language = language;
    this._editor.setOption('mode', CM_MODES[language] ?? 'text/plain');
    const code = this.getValue();
    if (code.trim() && !Object.values(TEMPLATES).includes(code)) return;
    const template = TEMPLATES[language] ?? '';
    this.setValue(template);
    const lines = template.split('\n');
    const line = lines.findIndex(l => l && !l.trim());
    if (line !== -1) this._editor.setCursor({ line, ch: lines[line].length });
  }

  // Switches highlighting only, never touching the content (unlike setLanguage).
  setMode(language) {
    this._language = language;
    this._editor.setOption('mode', CM_MODES[language] ?? 'text/plain');
  }

  setReadOnly(readOnly) { this._editor.setOption('readOnly', readOnly); }

  // Replaces the content as a fresh document, so undo can't reach a previous file.
  load(value) {
    this._editor.setValue(value);
    this._editor.clearHistory();
  }

  // Shows `node` below 1-based `line` until clearLineWidgets() (e.g. review comments).
  addLineWidget(line, node) {
    this._widgets ??= [];
    const index = Math.min(Math.max(line - 1, 0), this._editor.lineCount() - 1);
    this._widgets.push(this._editor.addLineWidget(index, node, { coverGutter: false, noHScroll: true }));
  }

  clearLineWidgets() {
    for (const widget of this._widgets ?? []) widget.clear();
    this._widgets = [];
  }

  scrollToLine(line) {
    const index = Math.max(line - 1, 0);
    this._editor.setCursor({ line: index, ch: 0 });
    this._editor.scrollIntoView({ line: index, ch: 0 }, 120);
  }

  // CodeMirror can't measure itself while hidden; call after showing it.
  refresh() { this._editor.refresh(); }

  // Sizes the editor to its content, between 100px and maxHeight.
  fitToContent(maxHeight) {
    this._editor.refresh();
    const contentH = this._editor.getScrollInfo().height;
    this._editor.setSize(null, Math.max(100, Math.min(contentH, maxHeight)));
  }
}
