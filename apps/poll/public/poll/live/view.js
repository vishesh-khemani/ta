import { renderUserBadge } from '/user.js';
import { CodeEditor } from '/codeEditor.js';

const PLAYGROUND_URL = 'https://code.visheshk.org/runner/';
const PLAYGROUND_ORIGIN = new URL(PLAYGROUND_URL).origin;

export class LiveView {
  constructor() {
    this._badge           = document.getElementById('user-badge');
    this._adminLink       = document.getElementById('admin-link');
    this._noSessionEl     = document.getElementById('no-session-state');
    this._joinEl          = document.getElementById('join-state');
    this._joinInput       = document.getElementById('join-code-input');
    this._joinBtn         = document.getElementById('join-btn');
    this._joinError       = document.getElementById('join-error');
    this._waitingEl       = document.getElementById('waiting-state');
    this._questionEl      = document.getElementById('question-state');
    this._questionText    = document.getElementById('question-text');
    this._choicesList     = document.getElementById('choices-list');
    this._multiSelectHint = document.getElementById('multi-select-hint');
    this._submitChoicesBtn = document.getElementById('submit-choices-btn');
    this._openEndedForm   = document.getElementById('open-ended-form');
    this._responseText    = document.getElementById('response-text');
    this._imageInput      = document.getElementById('image-input');
    this._imagePreview    = document.getElementById('image-preview');
    this._previewImg      = document.getElementById('preview-img');
    this._removeImageBtn  = document.getElementById('remove-image-btn');
    this._submitAnswerBtn      = document.getElementById('submit-answer-btn');
    this._codingForm           = document.getElementById('coding-form');
    this._runCodeBtn           = document.getElementById('run-code-btn');
    this._codingPlaygroundLink = document.getElementById('coding-playground-link');
    this._codingEditor         = new CodeEditor(document.getElementById('coding-response-text'), {
      onRun: () => {
        if (!this._runCodeBtn.classList.contains('hidden')) this._runCodeBtn.click();
      },
      plainToggle: true,
    });
    this._submitCodingBtn      = document.getElementById('submit-coding-btn');
    this._codingSyncNote       = document.getElementById('coding-sync-note');
    this._playgroundUrl = null;
    // What the editor held when the question appeared; Submit stays off until
    // the student changes it.
    this._codingStarter = '';
    this._codingEditor.onChange(() => {
      this._updatePlaygroundLink();
      this._updateCodingSubmit();
    });
    // The playground posts its edits back here (see apps/code runner sync).
    // A fresh token per question drops messages from a playground opened for
    // an earlier question.
    this._syncToken = null;
    this._syncedSinceSubmit = false;
    window.addEventListener('message', e => this._onPlaygroundMessage(e));
    this._codingPlaygroundLink.addEventListener('click', () => {
      if (this._playgroundUrl) {
        window.open(this._playgroundUrl, 'playground', 'width=1000,height=700,resizable=yes,scrollbars=yes');
      }
    });
    this._runModal        = document.getElementById('run-modal');
    this._runModalOutput  = document.getElementById('run-modal-output');
    this._runModalClose   = document.getElementById('run-modal-close');
    this._runModalClose.addEventListener('click', () => this._runModal.classList.add('hidden'));
    this._runModal.addEventListener('click', (e) => {
      if (e.target === this._runModal) this._runModal.classList.add('hidden');
    });
    this._submittedState       = document.getElementById('submitted-state');
    this._submittedAnswer = document.getElementById('submitted-answer');
    this._changeAnswerBtn = document.getElementById('change-answer-btn');
    this._submitError     = document.getElementById('submit-error');
    this._errorEl         = document.getElementById('error-message');
    this._refreshBtn      = document.getElementById('refresh-btn');

    this._currentQuestion  = null;
    this._pendingImageData = null;

    this._responseText.addEventListener('input', () => this._updateOpenEndedSubmit());

    this._imageInput.addEventListener('change', () => {
      const file = this._imageInput.files[0];
      if (!file) { this._clearImagePreview(); return; }
      const reader = new FileReader();
      reader.onload = () => {
        this._pendingImageData = reader.result;
        this._previewImg.src = reader.result;
        this._imagePreview.classList.remove('hidden');
        this._updateOpenEndedSubmit();
      };
      reader.readAsDataURL(file);
    });

    this._removeImageBtn.addEventListener('click', () => {
      this._imageInput.value = '';
      this._clearImagePreview();
    });
  }

  _clearImagePreview() {
    this._pendingImageData = null;
    this._previewImg.src = '';
    this._imagePreview.classList.add('hidden');
    this._updateOpenEndedSubmit();
  }

  // Submit stays off until there is some text or an image.
  _updateOpenEndedSubmit() {
    const blank = !this.getResponseText() && !this._pendingImageData;
    this._submitAnswerBtn.disabled = blank;
    this._submitAnswerBtn.title = blank ? 'Write an answer or attach an image first' : '';
  }

  getImageData() {
    return this._pendingImageData;
  }

  onRefresh(fn) {
    this._refreshBtn.addEventListener('click', fn);
  }

  setUser(user) {
    renderUserBadge(this._badge, user);
    this._badge.classList.remove('hidden');
    if (user.isAdmin) this._adminLink.classList.remove('hidden');
  }

  _hideAll() {
    this._noSessionEl.classList.add('hidden');
    this._joinEl.classList.add('hidden');
    this._waitingEl.classList.add('hidden');
    this._questionEl.classList.add('hidden');
  }

  showNoSession() {
    this._hideAll();
    this._noSessionEl.classList.remove('hidden');
  }

  showJoin() {
    this._hideAll();
    this._joinEl.classList.remove('hidden');
  }

  getJoinCode() {
    return this._joinInput.value.toUpperCase().trim();
  }

  onJoin(fn) {
    this._joinBtn.addEventListener('click', fn);
  }

  showJoinError(msg) {
    this._joinError.textContent = msg;
    this._joinError.classList.remove('hidden');
  }

  clearJoinError() {
    this._joinError.classList.add('hidden');
    this._joinError.textContent = '';
  }

  showWaiting() {
    this._hideAll();
    this._waitingEl.classList.remove('hidden');
  }

  showQuestion(question, { canRun = false } = {}) {
    this._syncToken = null;
    this._hideAll();
    this._currentQuestion = question;
    this._previousAnswer = null;
    this._questionText.innerHTML = DOMPurify.sanitize(marked.parse(question.question_text));

    this._submittedState.classList.add('hidden');
    this._submitError.classList.add('hidden');

    if (question.type === 'multiple-choice') {
      this._openEndedForm.classList.add('hidden');
      this._codingForm.classList.add('hidden');
      this._choicesList.innerHTML = '';
      question.choices.forEach((text, i) => {
        const li  = document.createElement('li');
        li.className = 'choice-item';

        const btn = document.createElement('button');
        btn.type      = 'button';
        btn.className = 'choice-btn';

        const marker = document.createElement('span');
        marker.className   = 'choice-marker';
        marker.textContent = String.fromCharCode(65 + i) + '.';

        const span       = document.createElement('span');
        span.textContent = text;

        btn.append(marker, span);
        btn.dataset.index = i;
        btn.dataset.text  = text;
        if (question.multi_select) btn.setAttribute('aria-pressed', 'false');
        li.append(btn);
        this._choicesList.append(li);
      });
      this._choicesList.classList.remove('hidden');
      this._setMultiSelectControls(!!question.multi_select);
    } else if (question.type === 'coding') {
      this._choicesList.classList.add('hidden');
      this._setMultiSelectControls(false);
      this._openEndedForm.classList.add('hidden');
      this._syncToken = crypto.randomUUID();
      this._syncedSinceSubmit = false;
      this._codingSyncNote.classList.add('hidden');
      this._codingEditor.setValue(question.starter_code ?? '');
      this._codingEditor.setLanguage(question.language);
      this._codingStarter = this._codingEditor.getValue();
      this._updateCodingSubmit();
      this._updatePlaygroundLink();
      if (canRun) {
        this._runCodeBtn.classList.remove('hidden');
      } else {
        this._runCodeBtn.classList.add('hidden');
      }
      this._codingForm.classList.remove('hidden');
    } else {
      this._choicesList.classList.add('hidden');
      this._setMultiSelectControls(false);
      this._codingForm.classList.add('hidden');
      this._responseText.value = '';
      this._imageInput.value = '';
      this._clearImagePreview();
      this._openEndedForm.classList.remove('hidden');
    }

    this._questionEl.classList.remove('hidden');
    if (question.type === 'coding') this._codingEditor.refresh();
  }

  _setMultiSelectControls(show) {
    this._multiSelectHint.classList.toggle('hidden', !show);
    this._submitChoicesBtn.classList.toggle('hidden', !show);
    this._updateChoicesSubmit();
  }

  // Multi-select Submit stays off until at least one choice is picked.
  _updateChoicesSubmit() {
    const none = this.getSelectedChoices().length === 0;
    this._submitChoicesBtn.disabled = none;
    this._submitChoicesBtn.title = none ? 'Select at least one choice first' : '';
  }

  // Single-select: a click submits that choice. Multi-select: a click toggles
  // the choice, and the Submit button (onSubmitChoices) sends the selection.
  onChoiceClick(fn) {
    this._choicesList.addEventListener('click', e => {
      const btn = e.target.closest('.choice-btn');
      if (!btn) return;
      if (this._currentQuestion?.multi_select) {
        const selected = btn.classList.toggle('selected');
        btn.setAttribute('aria-pressed', String(selected));
        this._updateChoicesSubmit();
        return;
      }
      fn(parseInt(btn.dataset.index, 10), btn.dataset.text);
    });
  }

  onSubmitChoices(fn) {
    this._submitChoicesBtn.addEventListener('click', fn);
  }

  getSelectedChoices() {
    return [...this._choicesList.querySelectorAll('.choice-btn.selected')]
      .map(btn => ({ index: parseInt(btn.dataset.index, 10), text: btn.dataset.text }));
  }

  onSubmitOpenEnded(fn) {
    this._submitAnswerBtn.addEventListener('click', fn);
  }

  getResponseText() {
    return this._responseText.value.trim();
  }

  getCodingResponseText() {
    return this._codingEditor.getValue().trim();
  }

  _updatePlaygroundLink() {
    const language = this._currentQuestion?.language;
    if (!language) return;
    const params = new URLSearchParams({ lang: language });
    const code = this._codingEditor.getValue();
    if (code) params.set('code', code);
    if (this._syncToken) {
      params.set('sync', this._syncToken);
      params.set('syncOrigin', location.origin);
    }
    this._playgroundUrl = PLAYGROUND_URL + '?' + params.toString();
  }

  _onPlaygroundMessage(e) {
    if (e.origin !== PLAYGROUND_ORIGIN || e.data?.type !== 'playground-sync') return;
    if (!this._syncToken || e.data.token !== this._syncToken || typeof e.data.code !== 'string') return;
    if (e.data.code === this._codingEditor.getValue()) return;
    this._codingEditor.setValue(e.data.code);
    this._syncedSinceSubmit = true;
    this._codingSyncNote.classList.remove('hidden');
  }

  _updateCodingSubmit() {
    const unchanged = this.isCodingUnchanged();
    this._submitCodingBtn.disabled = unchanged;
    this._submitCodingBtn.title = unchanged ? 'Change the code before submitting' : '';
  }

  isCodingUnchanged() {
    return this._codingEditor.getValue().trim() === this._codingStarter.trim();
  }

  onSubmitCoding(fn) {
    this._submitCodingBtn.addEventListener('click', fn);
  }

  onRunCode(fn) {
    this._runCodeBtn.addEventListener('click', fn);
  }

  showRunModal(output, { running = false, exitCode } = {}) {
    this._runModalOutput.textContent = running ? '…' : (output || '(no output)');
    this._runModal.classList.remove('hidden');
  }

  onChangeAnswer(fn) {
    this._changeAnswerBtn.addEventListener('click', fn);
  }

  showSubmitted(label, answer) {
    this._previousAnswer = answer ?? null;
    this._syncedSinceSubmit = false;
    this._choicesList.classList.add('hidden');
    this._setMultiSelectControls(false);
    this._openEndedForm.classList.add('hidden');
    this._codingForm.classList.add('hidden');
    this._submitError.classList.add('hidden');
    this._submittedAnswer.textContent = label;
    this._submittedState.classList.remove('hidden');
  }

  showSubmitError(msg) {
    this._submitError.textContent = msg;
    this._submitError.classList.remove('hidden');
  }

  resetSubmission() {
    this._submittedState.classList.add('hidden');
    this._submitError.classList.add('hidden');
    if (!this._currentQuestion) return;
    if (this._currentQuestion.type === 'multiple-choice') {
      const prev = new Set(this._previousAnswer?.choice_indices ?? [this._previousAnswer?.choice_index]);
      const multi = !!this._currentQuestion.multi_select;
      this._choicesList.querySelectorAll('.choice-btn').forEach((btn, i) => {
        btn.classList.toggle('selected', prev.has(i));
        if (multi) btn.setAttribute('aria-pressed', String(prev.has(i)));
      });
      this._choicesList.classList.remove('hidden');
      this._setMultiSelectControls(multi);
    } else if (this._currentQuestion.type === 'coding') {
      // Keep playground edits made after submitting rather than the old answer.
      if (!this._syncedSinceSubmit) this._codingEditor.setValue(this._previousAnswer?.response_text ?? '');
      this._codingForm.classList.remove('hidden');
      this._codingEditor.refresh();
    } else {
      this._responseText.value = this._previousAnswer?.response_text ?? '';
      const prevImage = this._previousAnswer?.image_data ?? null;
      this._pendingImageData = prevImage;
      if (prevImage) {
        this._previewImg.src = prevImage;
        this._imagePreview.classList.remove('hidden');
      } else {
        this._imageInput.value = '';
        this._imagePreview.classList.add('hidden');
      }
      this._updateOpenEndedSubmit();
      this._openEndedForm.classList.remove('hidden');
    }
  }

  showError(msg) {
    this._errorEl.textContent = msg;
    this._errorEl.classList.remove('hidden');
  }

  clearError() {
    this._errorEl.classList.add('hidden');
    this._errorEl.textContent = '';
  }
}
