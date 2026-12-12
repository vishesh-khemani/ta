import { LiveModel } from './model.js';
import { LiveView }  from './view.js';

const SESSION_KEY = 'poll_session_code';

class LiveController {
  constructor() {
    this.model               = new LiveModel();
    this.view                = new LiveView();
    this._currentSessionCode = null;
    this._lastSetAt          = undefined;
    this._canRun             = false;
    this._currentLanguage    = null;
    this._init();
  }

  async _init() {
    let user;
    try {
      const res = await fetch('/api/me');
      if (!res.ok) { location.href = '/'; return; }
      user = await res.json();
    } catch {
      location.href = '/';
      return;
    }

    try {
      const configRes = await this.model.fetchConfig();
      this._canRun = configRes.canRun ?? false;
    } catch {
      // non-fatal; run button will be hidden if canRun is false
    }

    this.view.setUser(user);

    this.view.onRefresh(() => this._poll());
    this.view.onJoin(() => {
      const entered = this.view.getJoinCode();
      if (entered === this._currentSessionCode) {
        sessionStorage.setItem(SESSION_KEY, this._currentSessionCode);
        this.view.clearJoinError();
        this._poll();
      } else {
        this.view.showJoinError('Invalid code. Try again.');
      }
    });

    this.view.onChoiceClick((index, text) => this._submitChoice(index, text));
    this.view.onSubmitChoices(() => this._submitChoices());
    this.view.onSubmitOpenEnded(() => this._submitOpenEnded());
    this.view.onSubmitCoding(() => this._submitCoding());
    this.view.onRunCode(() => this._runCode());
    this.view.onChangeAnswer(() => this.view.resetSubmission());

    const codeParam = new URLSearchParams(location.search).get('code');
    if (codeParam) sessionStorage.setItem(SESSION_KEY, codeParam);

    this._poll();
  }

  async _poll() {
    let session;
    try {
      session = await this.model.fetchSession();
    } catch {
      this.view.showError('Could not reach server.');
      return;
    }

    this.view.clearError();

    if (!session) {
      sessionStorage.removeItem(SESSION_KEY);
      this._currentSessionCode = null;
      this.view.showNoSession();
      this._lastSetAt = undefined;
      return;
    }

    this._currentSessionCode = session.code;
    const storedCode = sessionStorage.getItem(SESSION_KEY);
    if (storedCode !== session.code) {
      this.view.showJoin();
      return;
    }

    try {
      const entry = await this.model.fetchLiveQuestion();
      const setAt = entry?.set_at ?? null;
      if (setAt === this._lastSetAt) return;
      this._lastSetAt = setAt;
      if (entry) {
        this._currentLanguage = entry.question.language ?? null;
        this.view.showQuestion(entry.question, { canRun: this._canRun });
      } else {
        this._currentLanguage = null;
        this.view.showWaiting();
      }
    } catch {
      this.view.showError('Could not reach server.');
    }
  }

  async _submitChoice(index, text) {
    try {
      await this.model.submitAnswer({ choice_index: index });
      const letter = String.fromCharCode(65 + index);
      this.view.showSubmitted(`${letter}. ${text}`, { choice_index: index });
    } catch (err) {
      this.view.showSubmitError(err.details ?? err.error ?? 'Failed to submit.');
    }
  }

  async _submitChoices() {
    const selected = this.view.getSelectedChoices();
    if (selected.length === 0) {
      this.view.showSubmitError('Select at least one choice.');
      return;
    }
    const choice_indices = selected.map(c => c.index);
    try {
      await this.model.submitAnswer({ choice_indices });
      const label = selected.map(c => `${String.fromCharCode(65 + c.index)}. ${c.text}`).join(', ');
      this.view.showSubmitted(label, { choice_indices });
    } catch (err) {
      this.view.showSubmitError(err.details ?? err.error ?? 'Failed to submit.');
    }
  }

  async _runCode() {
    const code = this.view.getCodingResponseText();
    if (!code) {
      this.view.showSubmitError('Please enter code to run.');
      return;
    }
    this.view.showRunModal('Running…', { running: true });
    try {
      const { output, exitCode } = await this.model.runCode({
        language: this._currentLanguage,
        code,
      });
      this.view.showRunModal(output, { exitCode });
    } catch (err) {
      this.view.showRunModal(err.output ?? err.error ?? 'Failed to run code.', { exitCode: 1 });
    }
  }

  async _submitCoding() {
    const text = this.view.getCodingResponseText();
    if (!text) {
      this.view.showSubmitError('Please enter code before submitting.');
      return;
    }
    if (this.view.isCodingUnchanged()) {
      this.view.showSubmitError('Change the code before submitting.');
      return;
    }
    try {
      await this.model.submitAnswer({ response_text: text });
      const preview = text.length > 50 ? text.slice(0, 50) + '…' : text;
      this.view.showSubmitted(preview, { response_text: text });
    } catch (err) {
      this.view.showSubmitError(err.details ?? err.error ?? 'Failed to submit.');
    }
  }

  async _submitOpenEnded() {
    const text      = this.view.getResponseText();
    const imageData = this.view.getImageData();
    if (!text && !imageData) {
      this.view.showSubmitError('Please enter an answer or attach an image before submitting.');
      return;
    }
    const answer = {};
    if (text)      answer.response_text = text;
    if (imageData) answer.image_data    = imageData;
    try {
      await this.model.submitAnswer(answer);
      this.view.showSubmitted(text || 'Image submitted', answer);
    } catch (err) {
      this.view.showSubmitError(err.details ?? err.error ?? 'Failed to submit.');
    }
  }
}

new LiveController();
