import { renderUserBadge } from '/user.js';
import { TEMPLATES } from '/codeEditor.js';
import { diffLines } from './lineDiff.js';

export class PollView {
  constructor() {
    this._badge                = document.getElementById('user-badge');
    this._noSessionState       = document.getElementById('no-session-state');
    this._activeSessionState   = document.getElementById('active-session-state');
    this._sessionCode          = document.getElementById('session-code');
    this._startSessionBtn      = document.getElementById('start-session-btn');
    this._endSessionBtn        = document.getElementById('end-session-btn');
    this._liveQuestionPanel    = document.getElementById('live-question-panel');
    this._liveQuestionActions  = document.getElementById('live-question-actions');
    this._setQuestionLink      = document.getElementById('set-question-link');
    this._livePollLink         = document.getElementById('live-poll-link');
    this._replaceQuestionLink  = document.getElementById('replace-question-link');
    this._clearQuestionBtn     = document.getElementById('clear-question-btn');
    this._noLiveQuestion       = document.getElementById('no-live-question');
    this._liveQuestionContent  = document.getElementById('live-question-content');
    this._liveQuestionText     = document.getElementById('live-question-text');
    this._liveQuestionChoices  = document.getElementById('live-question-choices');
    this._liveQuestionHint     = document.getElementById('live-question-hint');
    this._questionTimer        = document.getElementById('question-timer');
    this._timerEndsAt          = null;
    this._timerTick            = null;
    this._submissionsPanel     = document.getElementById('submissions-panel');
    this._submissionsToggle    = document.getElementById('submissions-toggle');
    this._submissionCount      = document.getElementById('submission-count');
    this._submissionsList      = document.getElementById('submissions-list');
    this._collapsed = sessionStorage.getItem('responses_collapsed') !== 'false';
    this._submissionsToggle.setAttribute('aria-expanded', String(!this._collapsed));

    this._submissionsToggle.addEventListener('click', () => {
      this._collapsed = !this._collapsed;
      sessionStorage.setItem('responses_collapsed', String(this._collapsed));
      this._submissionsToggle.setAttribute('aria-expanded', String(!this._collapsed));
      this._submissionsList.classList.toggle('hidden', this._collapsed);
    });
    this._submissionsToggle.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this._submissionsToggle.click(); }
    });
  }

  setUser(user) {
    renderUserBadge(this._badge, user);
    this._badge.classList.remove('hidden');
  }

  showNoSession() {
    this._noSessionState.classList.remove('hidden');
    this._activeSessionState.classList.add('hidden');
  }

  showActiveSession(code) {
    this._sessionCode.textContent = code;
    this._livePollLink.href = `/poll/live/?code=${encodeURIComponent(code)}`;
    this._activeSessionState.classList.remove('hidden');
    this._noSessionState.classList.add('hidden');
  }

  onStartSession(fn)    { this._startSessionBtn.addEventListener('click', fn); }
  onEndSession(fn)      { this._endSessionBtn.addEventListener('click', fn); }
  onClearQuestion(fn)   { this._clearQuestionBtn.addEventListener('click', fn); }

  showLiveQuestion(liveQuestion) {
    this._liveQuestionPanel.classList.remove('hidden');
    this._liveQuestionActions.classList.remove('hidden');
    this._setTimer(liveQuestion?.ends_at ?? null, liveQuestion?.minutes);
    if (!liveQuestion) {
      this._noLiveQuestion.classList.remove('hidden');
      this._liveQuestionContent.classList.add('hidden');
      this._setQuestionLink.classList.remove('hidden');
      this._livePollLink.classList.add('hidden');
      this._replaceQuestionLink.classList.add('hidden');
      this._clearQuestionBtn.classList.add('hidden');
      return;
    }
    this._setQuestionLink.classList.add('hidden');
    this._livePollLink.classList.remove('hidden');
    this._replaceQuestionLink.classList.remove('hidden');
    this._clearQuestionBtn.classList.remove('hidden');
    const q = liveQuestion.question;
    this._noLiveQuestion.classList.add('hidden');
    this._liveQuestionText.textContent = q.question_text;
    if (q.type === 'multiple-choice') {
      this._liveQuestionChoices.innerHTML = '';
      q.choices.forEach((text, i) => {
        const li = document.createElement('li');
        li.textContent = `${String.fromCharCode(65 + i)}. ${text}`;
        this._liveQuestionChoices.append(li);
      });
      this._liveQuestionChoices.classList.remove('hidden');
    } else {
      this._liveQuestionChoices.classList.add('hidden');
    }
    this._liveQuestionHint.classList.toggle('hidden', !(q.type === 'multiple-choice' && q.multi_select));
    this._liveQuestionContent.classList.remove('hidden');
  }

  // Counts down to the question's ends_at (its time estimate), then counts up
  // in red as overtime. Hidden when the question has no time estimate.
  _setTimer(endsAt, minutes) {
    const end = endsAt ? Date.parse(endsAt) : null;
    if (end === this._timerEndsAt) return;
    this._timerEndsAt = end;
    clearInterval(this._timerTick);
    this._timerTick = null;
    this._questionTimer.classList.toggle('hidden', !end);
    if (!end) return;
    this._questionTimer.title = `Time estimate: ${minutes} min`;
    const render = () => {
      const left = Math.round((end - Date.now()) / 1000);
      const secs = Math.abs(left);
      const text = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
      this._questionTimer.textContent = left >= 0 ? `⏱ ${text}` : `⏱ +${text}`;
      this._questionTimer.classList.toggle('warning', left >= 0 && left < 60);
      this._questionTimer.classList.toggle('overtime', left < 0);
    };
    render();
    this._timerTick = setInterval(render, 1000);
  }

  clearLiveQuestion() {
    this._setTimer(null);
    this._liveQuestionPanel.classList.add('hidden');
    this._liveQuestionActions.classList.add('hidden');
    this._setQuestionLink.classList.add('hidden');
    this._livePollLink.classList.add('hidden');
    this._replaceQuestionLink.classList.add('hidden');
    this._clearQuestionBtn.classList.add('hidden');
    this._liveQuestionContent.classList.add('hidden');
    this._liveQuestionChoices.classList.add('hidden');
    this._liveQuestionHint.classList.add('hidden');
  }

  showSubmissions(submissions, question) {
    this._submissionsPanel.classList.remove('hidden');
    this._submissionCount.textContent = `(${submissions.length})`;
    this._submissionsList.classList.toggle('hidden', this._collapsed);
    this._submissionsList.innerHTML = '';

    if (submissions.length === 0) {
      const p = document.createElement('p');
      p.className   = 'no-submissions';
      p.textContent = 'No responses yet.';
      this._submissionsList.append(p);
      return;
    }

    if (question?.question?.type === 'multiple-choice') {
      const choices = question.question.choices ?? [];
      const counts  = new Array(choices.length).fill(0);
      for (const s of submissions) {
        const picked = Array.isArray(s.answer?.choice_indices) ? s.answer.choice_indices : [s.answer?.choice_index];
        for (const idx of picked) {
          if (idx >= 0 && idx < counts.length) counts[idx]++;
        }
      }
      const ul = document.createElement('ul');
      ul.className = 'submission-choice-list';
      choices.forEach((text, i) => {
        const li     = document.createElement('li');
        li.className = counts[i] > 0 ? 'submission-choice-row' : 'submission-choice-row zero';
        li.textContent = `${String.fromCharCode(65 + i)}. ${text} — ${counts[i]}`;
        ul.append(li);
      });
      this._submissionsList.append(ul);
    } else {
      const isCoding = question?.question?.type === 'coding';
      // What the student's editor started from: the starter code, or for
      // languages like Java and C++ with none, the editor's skeleton.
      const q        = question?.question;
      const starter  = q?.starter_code?.trim() ? q.starter_code : (TEMPLATES[q?.language] ?? '');
      const list = document.createElement('div');
      list.className = 'submission-response-list';
      for (const s of submissions) {
        const row    = document.createElement('div');
        row.className = 'response-row';
        const strong = document.createElement('strong');
        strong.textContent = s.username;
        row.append(strong);
        if (isCoding && s.answer?.response_text) {
          row.append(this._renderCode(s.answer.response_text, starter));
        } else if (s.answer?.response_text) {
          row.append(document.createTextNode(': ' + s.answer.response_text));
        }
        if (s.answer?.image_data) {
          const img = document.createElement('img');
          img.src       = s.answer.image_data;
          img.className = 'response-img';
          img.alt       = '';
          row.append(img);
        }
        list.append(row);
      }
      this._submissionsList.append(list);
    }
  }

  // A coding answer as a code block; against the starter code, lines the student
  // added are highlighted and starter lines they removed are struck through.
  _renderCode(code, starter) {
    const pre = document.createElement('pre');
    pre.className = 'response-code';
    const lines = starter.trim()
      ? diffLines(starter, code)
      : code.split(/\r?\n/).map(text => ({ type: 'same', text }));
    for (const { type, text } of lines) {
      const line = document.createElement('div');
      line.className = `code-line ${type}`;
      line.textContent = text || ' ';
      if (type !== 'same') line.title = type === 'added' ? 'Added' : 'Removed from starter code';
      pre.append(line);
    }
    return pre;
  }

  hideSubmissions() {
    this._submissionsPanel.classList.add('hidden');
    this._submissionsList.innerHTML = '';
    this._submissionCount.textContent = '';
  }
}
