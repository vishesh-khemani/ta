export class PollModel {
  async fetchSession() {
    const res = await fetch('/api/poll/session');
    if (!res.ok) throw new Error('fetch_failed');
    return (await res.json()).session;
  }

  async startSession() {
    return this._sessionAction('start');
  }

  async endSession() {
    return this._sessionAction('end');
  }

  async _sessionAction(action) {
    const res = await fetch('/api/poll/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body:   JSON.stringify({ action }),
    });
    const data = await res.json();
    if (!res.ok) throw data;
    return data;
  }

  async setLiveQuestion({ type, question_text, choices, multi_select, language, starter_code, set_by, set_by_username }) {
    const body = { type, question_text, set_by, set_by_username };
    if (type === 'multiple-choice') {
      body.choices = choices;
      if (multi_select) body.multi_select = true;
    }
    if (type === 'coding') {
      body.language = language;
      if (starter_code) body.starter_code = starter_code;
    }

    const res = await fetch('/api/poll/question', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body:   JSON.stringify(body),
    });

    const data = await res.json();
    if (!res.ok) throw data;
    return data;
  }

  async clearQuestion() {
    const res = await fetch('/api/poll/question', { method: 'DELETE' });
    if (!res.ok) throw await res.json().catch(() => ({}));
  }

  async fetchSubmissions() {
    const res = await fetch('/api/poll/submission');
    if (!res.ok) throw new Error('fetch_failed');
    return res.json();
  }
}
