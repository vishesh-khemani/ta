import { PollModel } from './model.js';
import { PollView }  from './view.js';

class PollController {
  constructor() {
    this.model = new PollModel();
    this.view  = new PollView();

    // Show username if logged in; no redirect — page works without auth (projector use).
    // Also relay the token to parent frame so the slidev-addon can use it for Bearer auth.
    fetch('/api/me')
      .then(r => r.ok ? r.json() : null)
      .then(user => {
        if (!user) return;
        const name = [user.first_name, user.last_name].filter(Boolean).join(' ')
          || user.github_name
          || user.github_username;
        this.view.setUsername(name);
      })
      .catch(() => {});

    fetch('/api/token')
      .then(r => r.json())
      .then(({ token }) => {
        if (token) window.parent.postMessage({ type: 'POLL_AUTH_TOKEN', token }, '*');
      })
      .catch(() => {});

    this.model.load();
    if (this.model.question) {
      this.view.showQuestion(this.model.question);
    } else if (this.model.error) {
      this.view.showError(this.model.error);
    } else {
      this.view.showWaiting();
    }

    window.addEventListener('message', (e) => this._onMessage(e));
  }

  async _onMessage(e) {
    if (e.data?.type !== 'MAKE_LIVE') return;
    console.debug('[show] MAKE_LIVE received', { origin: e.origin, question: e.data.question });

    const token = e.data.token || sessionStorage.getItem(TOKEN_KEY);
    if (!token) {
      console.debug('[show] no token in message or sessionStorage — sending failure');
      e.source.postMessage({ type: 'MAKE_LIVE_RESULT', success: false, questionKey: e.data.questionKey }, e.origin);
      return;
    }
    console.debug('[show] token found, posting to /api/poll/question');

    try {
      const res = await fetch('/api/poll/question', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(e.data.question),
      });
      console.debug('[show] /api/poll/question response', { status: res.status, ok: res.ok });
      const questionKey = e.data.questionKey;
      if (res.ok) {
        e.source.postMessage({ type: 'MAKE_LIVE_RESULT', success: true, questionKey }, e.origin);
      } else {
        let error = 'unknown';
        try { error = (await res.json()).error ?? error; } catch {}
        e.source.postMessage({ type: 'MAKE_LIVE_RESULT', success: false, error, questionKey }, e.origin);
      }
    } catch (err) {
      console.debug('[show] fetch error', err);
      e.source.postMessage({ type: 'MAKE_LIVE_RESULT', success: false, error: 'network_error', questionKey: e.data.questionKey }, e.origin);
    }
  }
}

new PollController();
