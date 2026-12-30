// CodeMirror 5 code editor shared by the code runner and poll coding answers.
// Pages must load CodeMirror, its mode/hint addons and codeEditor.css first.

const CM_MODES = {
  javascript: 'text/javascript',
  typescript: 'text/typescript',
  python:     'text/x-python',
  java:       'text/x-java',
  cpp:        'text/x-c++src',
  c:          'text/x-csrc',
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

// The code service requires Java to define a class and C and C++ to define main,
// so those languages start from a skeleton. The blank indented line is where the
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
  c: [
    '#include <stdio.h>',
    '',
    'int main(void) {',
    '  ',
    '  return 0;',
    '}',
  ].join('\n'),
};

const PLAIN_KEY = 'codeEditor.plain';
// Typing inserts a character or two per change (an input method a word).
// Anything longer arriving as "typing" came from elsewhere, e.g. a
// middle-click paste on Linux, so the paste guard treats it as a paste.
const MAX_TYPED_INSERT = 40;
const DIFF_GUTTER = 'cm-diff-gutter';

// Plain-text mode swaps CodeMirror for the native textarea, which every screen
// reader handles. The choice is per viewer; storage may be unavailable.
function prefersPlain() {
  if (new URLSearchParams(location.search).get('plain') === '1') return true;
  try { return localStorage.getItem(PLAIN_KEY) === 'true'; } catch { return false; }
}

function savePlain(plain) {
  try { localStorage.setItem(PLAIN_KEY, String(plain)); } catch {}
}

function labelFor(textarea) {
  const label = textarea.id && document.querySelector(`label[for="${CSS.escape(textarea.id)}"]`);
  return label?.textContent.trim() || textarea.getAttribute('aria-label') || 'Code editor';
}

function pasteInfo(text) {
  return { chars: text.length, lines: text ? text.split('\n').length : 0 };
}

// What a copy or cut takes: the selection, or with nothing selected the
// whole line (CodeMirror's line-wise copy).
function copiedText(cm) {
  return cm.somethingSelected() ? cm.getSelection() : cm.getLine(cm.getCursor().line) ?? '';
}

function editKind(origin, inserted) {
  if (origin === 'paste' || origin === 'drop') return 'paste';
  if (origin === '+input' || origin === '*compose') return inserted > MAX_TYPED_INSERT ? 'paste' : 'typed';
  if (['complete', '+indent', '+delete', 'cut', 'drag'].includes(origin)) return 'typed';
  if (origin === 'undo' || origin === 'redo') return 'history';
  return 'other';
}

export class CodeEditor {
  // onRun: called on Shift-Enter. resizable: adds a drag handle (mouse only).
  // plainToggle: shows a "Plain text editor" checkbox before the editor.
  constructor(textarea, { language = '', onRun = null, resizable = false, plainToggle = false } = {}) {
    this._language = language;
    this._textarea = textarea;
    this._resizable = resizable;
    this._changeFns = [];
    this._editFns = [];
    this._pasteGuard = null;
    this._readOnly = false;
    this._label = labelFor(textarea);
    this._options = {
      lineNumbers:       true,
      indentUnit:        2,
      tabSize:           2,
      indentWithTabs:    false,
      lineWrapping:      false,
      matchBrackets:     true,
      autoCloseBrackets: true,
      // The code itself is the editable region, so screen readers can read
      // every line (the default hidden-textarea input can't).
      inputStyle:        'contenteditable',
      screenReaderLabel: this._label,
      // Tab indents inside the editor; Esc leaves it for keyboard users.
      extraKeys: {
        'Ctrl-Space':  'autocomplete',
        'Shift-Enter': () => onRun?.(),
        'Esc':         cm => cm.getInputField().blur(),
      },
      hintOptions: {
        hint: (cm, options) => {
          const fn = this._language === 'javascript'
            ? CodeMirror.hint.javascript
            : CodeMirror.hint.anyword;
          return fn(cm, options);
        },
        completeSingle: false,
      },
    };
    textarea.addEventListener('input', e => {
      if (this._editor) return;
      this._emitPlainEdit(e);
      this._emitChange();
    });
    // The paste guard covers the plain textarea too.
    for (const type of ['paste', 'drop']) {
      textarea.addEventListener(type, e => {
        if (this._editor || !this._pasteGuard || textarea.readOnly) return;
        const text = type === 'paste' ? e.clipboardData?.getData('text/plain') ?? '' : e.dataTransfer?.getData('text/plain') ?? '';
        if (this._pasteGuard.isAllowed(text)) return;
        e.preventDefault();
        this._pasteGuard.onBlocked(pasteInfo(text));
      });
    }
    this._plainLength = textarea.value.length;
    textarea.addEventListener('keydown', e => {
      if (!this._editor && e.key === 'Enter' && e.shiftKey) { e.preventDefault(); onRun?.(); }
    });
    if (plainToggle) this._initPlainToggle();
    if (plainToggle && prefersPlain()) this._enterPlain();
    else this._enterRich();
  }

  get plain() { return !this._editor; }

  _initPlainToggle() {
    const row = document.createElement('label');
    row.className = 'code-editor-plain-toggle';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = prefersPlain();
    row.append(box, ' Plain text editor (screen-reader friendly)');
    this._textarea.before(row);
    box.addEventListener('change', () => {
      savePlain(box.checked);
      this.setPlain(box.checked);
    });
  }

  // Switches between CodeMirror and the native textarea, keeping the code.
  setPlain(plain) {
    if (plain === this.plain) return;
    if (plain) this._enterPlain(); else this._enterRich();
  }

  _enterRich() {
    this._textarea.classList.remove('code-editor-plain');
    this._textarea.removeAttribute('aria-label');
    this._editor = CodeMirror.fromTextArea(this._textarea, {
      ...this._options,
      mode:     CM_MODES[this._language] ?? 'text/plain',
      readOnly: this._readOnly,
    });
    this._editor.on('change', () => this._emitChange());
    this._editor.on('beforeChange', (cm, change) => this._guardChange(change));
    this._editor.on('changes', (cm, changes) => this._emitEdits(changes));
    // Copies and drags out of this editor are the workspace's own text.
    for (const type of ['copy', 'cut', 'dragstart']) {
      this._editor.on(type, cm => this._pasteGuard?.onCopy?.(copiedText(cm)));
    }
    if (this._resizable) this._initResize();
    this._applyDiffMarks();
  }

  _enterPlain() {
    if (this._editor) {
      this._editor.toTextArea();
      this._editor = null;
      this._widgets = [];
    }
    this._textarea.classList.add('code-editor-plain');
    this._textarea.setAttribute('aria-label', this._label);
    this._textarea.readOnly = !!this._readOnly;
    this._fitPlain();
  }

  _fitPlain() {
    const lines = this._textarea.value.split('\n').length;
    this._textarea.rows = Math.max(8, Math.min(lines + 1, 30));
  }

  // Pasted or dropped text (or a long "typed" insert) that the guard doesn't
  // allow is dropped before it reaches the document.
  _guardChange(change) {
    const guard = this._pasteGuard;
    if (!guard || this._readOnly) return;
    const text = change.text.join('\n');
    const pasted = change.origin === 'paste' || change.origin === 'drop'
      || ((change.origin === '+input' || change.origin === '*compose') && text.length > MAX_TYPED_INSERT);
    if (!pasted || guard.isAllowed(text)) return;
    change.cancel();
    guard.onBlocked(pasteInfo(text));
  }

  _emitEdits(changes) {
    if (!this._editFns.length) return;
    for (const c of changes) {
      const inserted = c.text.join('\n').length;
      this._emitEdit({ kind: editKind(c.origin, inserted), inserted, removed: c.removed.join('\n').length });
    }
  }

  // The textarea doesn't say what it replaced, so the change in length stands in.
  _emitPlainEdit(e) {
    const length = this._textarea.value.length;
    const delta = length - this._plainLength;
    this._plainLength = length;
    if (!this._editFns.length) return;
    const origin = e.inputType === 'insertFromPaste' ? 'paste'
      : e.inputType === 'insertFromDrop' ? 'drop'
      : e.inputType?.startsWith('history') ? 'undo' : '+input';
    const inserted = Math.max(delta, 0);
    this._emitEdit({ kind: editKind(origin, inserted), inserted, removed: Math.max(-delta, 0) });
  }

  _emitEdit(edit) {
    for (const fn of this._editFns) fn(edit);
  }

  _emitChange() {
    const value = this.getValue();
    for (const fn of this._changeFns) fn(value);
  }

  _initResize() {
    const wrapper = this._editor.getWrapperElement();
    const handle = document.createElement('div');
    handle.className = 'editor-resize-handle';
    handle.setAttribute('aria-hidden', 'true');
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
        this._editor?.setSize(w, h);
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  getValue() { return this._editor ? this._editor.getValue() : this._textarea.value; }

  setValue(value) {
    if (this._editor) return this._editor.setValue(value);
    if (this._textarea.value === value) return;
    this._textarea.value = value;
    this._fitPlain();
    this._emitChange();
  }

  onChange(fn) { this._changeFns.push(fn); }

  // fn({ kind, inserted, removed }) for each edit the user makes, with
  // character counts. kind: 'typed' (keys, input methods, autocomplete),
  // 'paste' (pasted or dropped, as the paste guard allowed), 'history' (undo
  // or redo) or 'other' (e.g. loading a file).
  onEdit(fn) { this._editFns.push(fn); }

  // Blocks pasting and dropping text the guard doesn't allow, or null to
  // allow everything. guard: { isAllowed(text) -> bool, onBlocked({ chars,
  // lines }), onCopy?(text) } - onCopy hears text copied, cut or dragged out
  // of this editor.
  setPasteGuard(guard) { this._pasteGuard = guard; }

  // Switches highlighting. Fills an empty editor with the language's skeleton;
  // an untouched skeleton is swapped (or cleared) for the new language.
  setLanguage(language) {
    this.setMode(language);
    const code = this.getValue();
    if (code.trim() && !Object.values(TEMPLATES).includes(code)) return;
    const template = TEMPLATES[language] ?? '';
    this.setValue(template);
    const lines = template.split('\n');
    const line = lines.findIndex(l => l && !l.trim());
    if (line === -1) return;
    if (this._editor) {
      this._editor.setCursor({ line, ch: lines[line].length });
    } else {
      const offset = lines.slice(0, line + 1).join('\n').length;
      this._textarea.setSelectionRange(offset, offset);
    }
  }

  // Switches highlighting only, never touching the content (unlike setLanguage).
  setMode(language) {
    this._language = language;
    this._editor?.setOption('mode', CM_MODES[language] ?? 'text/plain');
  }

  setReadOnly(readOnly) {
    this._readOnly = readOnly;
    if (this._editor) this._editor.setOption('readOnly', readOnly);
    else this._textarea.readOnly = !!readOnly;
  }

  // Replaces the content as a fresh document, so undo can't reach a previous file.
  load(value) {
    if (!this._editor) {
      this.setValue(value);
      this._plainLength = this._textarea.value.length;
      return;
    }
    this._editor.setValue(value);
    this._editor.clearHistory();
  }

  // Shows `node` below 1-based `line` until clearLineWidgets() (e.g. review comments).
  // Not shown in plain-text mode.
  addLineWidget(line, node) {
    if (!this._editor) return;
    this._widgets ??= [];
    const index = Math.min(Math.max(line - 1, 0), this._editor.lineCount() - 1);
    this._widgets.push(this._editor.addLineWidget(index, node, { coverGutter: false, noHScroll: true }));
  }

  clearLineWidgets() {
    for (const widget of this._widgets ?? []) widget.clear();
    this._widgets = [];
  }

  // Marks lines changed against an earlier version, in a gutter beside the
  // line numbers (added only once a page uses it). marks: [{ line (0-based),
  // type: 'added' | 'modified' | 'deleted', below?, title? }]; [] clears them.
  // A 'deleted' mark sits above its line, or below it with `below`.
  // Not shown in plain-text mode.
  setDiffMarks(marks) {
    this._diffMarks = marks;
    this._applyDiffMarks();
  }

  _applyDiffMarks() {
    const cm = this._editor;
    if (!cm || !this._diffMarks) return;
    cm.operation(() => {
      if (!cm.getOption('gutters').includes(DIFF_GUTTER)) cm.setOption('gutters', ['CodeMirror-linenumbers', DIFF_GUTTER]);
      cm.clearGutter(DIFF_GUTTER);
      for (const handle of this._diffLines ?? []) {
        cm.removeLineClass(handle, 'background', 'cm-diff-added');
        cm.removeLineClass(handle, 'background', 'cm-diff-modified');
      }
      this._diffLines = [];
      const last = cm.lineCount() - 1;
      for (const { line, type, below, title } of this._diffMarks) {
        if (line < 0 || line > last) continue;
        const el = document.createElement('div');
        el.className = `cm-diff-mark ${type}${below ? ' below' : ''}`;
        if (title) el.title = title;
        cm.setGutterMarker(line, DIFF_GUTTER, el);
        if (type !== 'deleted') this._diffLines.push(cm.addLineClass(line, 'background', `cm-diff-${type}`));
      }
    });
  }

  scrollToLine(line) {
    const index = Math.max(line - 1, 0);
    if (!this._editor) {
      const offset = this._textarea.value.split('\n').slice(0, index).join('\n').length + (index ? 1 : 0);
      this._textarea.focus();
      this._textarea.setSelectionRange(offset, offset);
      return;
    }
    this._editor.setCursor({ line: index, ch: 0 });
    this._editor.scrollIntoView({ line: index, ch: 0 }, 120);
  }

  // CodeMirror can't measure itself while hidden; call after showing it.
  refresh() { this._editor?.refresh(); }

  // Sizes the editor to its content, between 100px and maxHeight.
  fitToContent(maxHeight) {
    if (!this._editor) return this._fitPlain();
    this._editor.refresh();
    const contentH = this._editor.getScrollInfo().height;
    this._editor.setSize(null, Math.max(100, Math.min(contentH, maxHeight)));
  }
}
