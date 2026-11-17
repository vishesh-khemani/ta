import { renderUserBadge } from '/user.js';

export class QuestionView {
  constructor() {
    this._badge          = document.getElementById('user-badge');
    this._noSessionEl    = document.getElementById('no-session-state');
    this._typeSelect     = document.getElementById('question-type');
    this._questionText   = document.getElementById('question-text');
    this._choicesSection = document.getElementById('choices-section');
    this._choicesList    = document.getElementById('choices-list');
    this._addChoiceBtn   = document.getElementById('add-choice');
    this._multiSelect    = document.getElementById('multi-select');
    this._codingSection  = document.getElementById('coding-section');
    this._codingLanguage = document.getElementById('coding-language');
    this._starterCode    = document.getElementById('starter-code');
    this._form           = document.getElementById('question-form');
    this._submitBtn      = this._form.querySelector('[type="submit"]');
    this._status         = document.getElementById('status');
  }

  setUser(user) {
    renderUserBadge(this._badge, user);
    this._badge.classList.remove('hidden');
  }

  showNoSession() {
    this._noSessionEl.classList.remove('hidden');
    this._submitBtn.disabled = true;
  }

  enableSubmit() {
    this._submitBtn.disabled = false;
  }

  showChoicesSection()  { this._choicesSection.classList.remove('hidden'); }
  hideChoicesSection()  { this._choicesSection.classList.add('hidden'); }
  showCodingSection()   { this._codingSection.classList.remove('hidden'); }
  hideCodingSection()   { this._codingSection.classList.add('hidden'); }

  addChoiceInput(value) {
    const li    = document.createElement('li');
    li.className = 'choice-row';

    const input        = document.createElement('input');
    input.type         = 'text';
    input.placeholder  = 'Choice text';
    input.value        = value;

    const btn        = document.createElement('button');
    btn.type         = 'button';
    btn.className    = 'btn-remove';
    btn.textContent  = 'Remove';
    btn.addEventListener('click', () => li.remove());

    li.append(input, btn);
    this._choicesList.appendChild(li);
  }

  getFormValues() {
    const type          = this._typeSelect.value;
    const question_text = this._questionText.value;
    const choices = [...this._choicesList.querySelectorAll('input[type="text"]')]
      .map(i => i.value.trim())
      .filter(Boolean);
    const language     = this._codingLanguage.value.trim();
    const starter_code = this._starterCode.value;
    const multi_select = this._multiSelect.checked;
    return { type, question_text, choices, multi_select, language, starter_code };
  }

  showSuccess(msg) {
    this._status.textContent = msg;
    this._status.className   = 'status-success';
    this._status.classList.remove('hidden');
  }

  showError(msg) {
    this._status.textContent = msg;
    this._status.className   = 'status-error';
    this._status.classList.remove('hidden');
  }

  clearStatus() {
    this._status.className = 'hidden';
    this._status.textContent = '';
  }

  onTypeChange(fn)  { this._typeSelect.addEventListener('change', () => fn(this._typeSelect.value)); }
  onAddChoice(fn)   { this._addChoiceBtn.addEventListener('click', fn); }
  onSubmit(fn) {
    this._form.addEventListener('submit', e => { e.preventDefault(); fn(); });
  }
}
