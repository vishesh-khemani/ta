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

    this._initAttribution();
  }

  async _initAttribution() {
    let courses = [];
    try {
      const res = await fetch('/api/hw/courses');
      if (res.ok) ({ courses } = await res.json());
    } catch { /* hw service may not be running */ }

    this.view.setCourses(courses);

    const savedId = localStorage.getItem('poll_attr_course_id');
    if (savedId) {
      this.view.setCourseValue(savedId);
      await this._loadPeople(savedId);
    }

    this.view.onCourseChange(async id => {
      this.view.clearAttributionFeedback();
      if (id) {
        localStorage.setItem('poll_attr_course_id', id);
        await this._loadPeople(id);
      }
    });

    this.view.onAttribution(async username => {
      try {
        const res = await fetch('/api/poll/engagement/manual', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username }),
        });
        if (res.ok) {
          this.view.showAttributionSuccess(username);
        } else {
          const { error } = await res.json().catch(() => ({}));
          this.view.showAttributionError(error ?? `Request failed (${res.status})`);
        }
      } catch {
        this.view.showAttributionError('Network error');
      }
    });
  }

  async _loadPeople(courseId) {
    try {
      const res = await fetch(`/api/hw/courses/${courseId}/people`);
      if (!res.ok) { this.view.setPeople([]); return; }
      const { people } = await res.json();
      this.view.setPeople((people ?? []).filter(p => p.github_user));
    } catch {
      this.view.setPeople([]);
    }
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
