import { PollModel } from './model.js';
import { PollView }  from './view.js';

const SUBMISSION_INTERVAL_MS = 5000;

class PollController {
  constructor() {
    this.model = new PollModel();
    this.view  = new PollView();
    this._submissionTimer = null;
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

    let session;
    try {
      session = await this.model.fetchSession();
    } catch {
      session = null;
    }

    if (session) {
      this.view.showActiveSession(session.code);
      this._startSubmissionPolling();
    } else {
      this.view.showNoSession();
    }

    this.view.onStartSession(async () => {
      try {
        const { session: s } = await this.model.startSession();
        this.view.showActiveSession(s.code);
        this._startSubmissionPolling();
      } catch {
        // start-session errors are rare; silently ignore for now
      }
    });

    this.view.onEndSession(async () => {
      try {
        await this.model.endSession();
        this.view.showNoSession();
        this._stopSubmissionPolling();
        this.view.clearLiveQuestion();
        this.view.hideSubmissions();
      } catch {
        // end-session errors are rare; silently ignore for now
      }
    });
  }

  _startSubmissionPolling() {
    this._stopSubmissionPolling();
    this._refreshSubmissions();
    this._submissionTimer = setInterval(() => this._refreshSubmissions(), SUBMISSION_INTERVAL_MS);
  }

  _stopSubmissionPolling() {
    if (this._submissionTimer !== null) {
      clearInterval(this._submissionTimer);
      this._submissionTimer = null;
    }
  }

  async _refreshSubmissions() {
    try {
      const { submissions, question } = await this.model.fetchSubmissions();
      this.view.showLiveQuestion(question);
      this.view.showSubmissions(submissions, question);
    } catch {
      // silently ignore
    }
  }
}

new PollController();
