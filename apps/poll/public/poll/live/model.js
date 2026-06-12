export class LiveModel {
  async fetchSession() {
    const res = await fetch('/api/poll/session');
    if (!res.ok) throw new Error('fetch_failed');
    return (await res.json()).session;
  }

  async fetchLiveQuestion() {
    const res = await fetch('/api/poll/question');
    if (!res.ok) throw new Error('fetch_failed');
    const data = await res.json();
    return data.liveQuestion;
  }

  async fetchConfig() {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error('fetch_failed');
    return res.json();
  }

  async runCode({ language, code }) {
    const res = await fetch('/api/code/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language, code }),
    });
    const data = await res.json();
    if (!res.ok) throw data;
    return data;
  }

  async submitAnswer(answer) {
    const res = await fetch('/api/poll/submission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(answer),
    });
    const data = await res.json();
    if (!res.ok) throw data;
    return data.submission;
  }
}
