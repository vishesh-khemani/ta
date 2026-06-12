import { PollModel }    from '../model.js';
import { QuestionView } from './view.js';

class QuestionController {
  constructor() {
    this.model = new PollModel();
    this.view  = new QuestionView();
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

    if (!user.isAdmin) {
      location.href = '/poll/live/';
      return;
    }

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ')
      || user.github_name
      || user.github_username;
    this.view.setUsername(name);

    this._sub      = user.sub;
    this._username = user.github_username;

    let session;
    try {
      session = await this.model.fetchSession();
    } catch {
      session = null;
    }

    if (!session) {
      this.view.showNoSession();
    } else {
      this.view.enableSubmit();
    }

    this.view.onTypeChange(type => {
      type === 'multiple-choice' ? this.view.showChoicesSection() : this.view.hideChoicesSection();
      type === 'coding'          ? this.view.showCodingSection()  : this.view.hideCodingSection();
    });

    this.view.onAddChoice(() => this.view.addChoiceInput(''));

    this.view.onSubmit(async () => {
      this.view.clearStatus();
      const { type, question_text, choices, language, starter_code } = this.view.getFormValues();

      if (!question_text.trim()) {
        return this.view.showError('Question text is required.');
      }
      if (type === 'multiple-choice' && choices.length < 2) {
        return this.view.showError('Add at least 2 choices for a multiple-choice question.');
      }
      if (type === 'coding' && !language) {
        return this.view.showError('Language is required for a coding question.');
      }

      try {
        await this.model.setLiveQuestion({
          type,
          question_text: question_text.trim(),
          choices,
          language,
          starter_code,
          set_by:          this._sub,
          set_by_username: this._username,
        });
        this.view.showSuccess('Question is now live!');
      } catch (err) {
        const msg = err.error === 'forbidden'
          ? 'Only admins can set the live question.'
          : err.error === 'no_active_session'
          ? 'Start a session first.'
          : (err.details ?? err.error ?? 'Failed to set question.');
        this.view.showError(msg);
      }
    });

    this.view.showChoicesSection();
    this.view.addChoiceInput('');
    this.view.addChoiceInput('');
  }
}

new QuestionController();
