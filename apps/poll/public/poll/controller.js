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
    console.log('[poll] _init start');
    let user;
    try {
      const res = await fetch('/api/me');
      if (!res.ok) { console.log('[poll] /api/me not ok, redirecting'); location.href = '/'; return; }
      user = await res.json();
      console.log('[poll] user fetched', user.github_username, 'isAdmin:', user.isAdmin);
    } catch (e) {
      console.log('[poll] /api/me error', e);
      location.href = '/';
      return;
    }

    if (!user.isAdmin) {
      console.log('[poll] not admin, redirecting to /poll/live/');
      location.href = '/poll/live/';
      return;
    }

    this.view.setUser(user);

    let session;
    try {
      session = await this.model.fetchSession();
      console.log('[poll] session fetched', session ? `code=${session.code}` : 'none');
    } catch (e) {
      console.log('[poll] fetchSession error', e);
      session = null;
    }

    if (session) {
      this.view.showActiveSession(session.code);
      this._startSubmissionPolling();
    } else {
      this.view.showNoSession();
    }
    console.log('[poll] _init done, listeners registered');

    this.view.onStartSession(async () => {
      console.log('[poll] startSession clicked');
      try {
        const { session: s } = await this.model.startSession();
        console.log('[poll] session started', s.code);
        this.view.showActiveSession(s.code);
        this._startSubmissionPolling();
      } catch (e) {
        console.log('[poll] startSession error', e);
      }
    });

    this.view.onClearQuestion(async () => {
      try {
        await this.model.clearQuestion();
        this.view.showLiveQuestion(null);
        this.view.hideSubmissions();
      } catch (e) {
        console.log('[poll] clearQuestion error', e);
      }
    });

    this.view.onEndSession(async () => {
      console.log('[poll] endSession clicked');
      try {
        await this.model.endSession();
        console.log('[poll] session ended');
        this.view.showNoSession();
        this._stopSubmissionPolling();
        this.view.clearLiveQuestion();
        this.view.hideSubmissions();
      } catch (e) {
        console.log('[poll] endSession error', e);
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
