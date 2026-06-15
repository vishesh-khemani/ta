import { renderUserBadge } from '/user.js';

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
    this._submissionsPanel     = document.getElementById('submissions-panel');
    this._submissionsToggle    = document.getElementById('submissions-toggle');
    this._submissionCount      = document.getElementById('submission-count');
    this._submissionsList      = document.getElementById('submissions-list');
    this._attrToggle           = document.getElementById('attribution-toggle');
    this._attrBody             = document.getElementById('attribution-body');
    this._attrForm             = document.getElementById('attribution-form');
    this._attrCourse           = document.getElementById('attr-course');
    this._attrStudent          = document.getElementById('attr-student');
    this._attrBtn              = document.getElementById('attr-btn');
    this._attrSuccess          = document.getElementById('attr-success');
    this._attrError            = document.getElementById('attr-error');
    this._collapsed = sessionStorage.getItem('responses_collapsed') !== 'false';
    this._attrCollapsed = sessionStorage.getItem('attr_collapsed') !== 'false';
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

    this._attrToggle.setAttribute('aria-expanded', String(!this._attrCollapsed));
    this._attrBody.classList.toggle('hidden', this._attrCollapsed);
    this._attrToggle.addEventListener('click', () => {
      this._attrCollapsed = !this._attrCollapsed;
      sessionStorage.setItem('attr_collapsed', String(this._attrCollapsed));
      this._attrToggle.setAttribute('aria-expanded', String(!this._attrCollapsed));
      this._attrBody.classList.toggle('hidden', this._attrCollapsed);
    });
    this._attrToggle.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this._attrToggle.click(); }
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
    this._liveQuestionContent.classList.remove('hidden');
  }

  clearLiveQuestion() {
    this._liveQuestionPanel.classList.add('hidden');
    this._liveQuestionActions.classList.add('hidden');
    this._setQuestionLink.classList.add('hidden');
    this._livePollLink.classList.add('hidden');
    this._replaceQuestionLink.classList.add('hidden');
    this._clearQuestionBtn.classList.add('hidden');
    this._liveQuestionContent.classList.add('hidden');
    this._liveQuestionChoices.classList.add('hidden');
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
        const idx = s.answer?.choice_index;
        if (idx >= 0 && idx < counts.length) counts[idx]++;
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
      const list = document.createElement('div');
      list.className = 'submission-response-list';
      for (const s of submissions) {
        const row    = document.createElement('div');
        row.className = 'response-row';
        const strong = document.createElement('strong');
        strong.textContent = s.username;
        row.append(strong);
        if (s.answer?.response_text) {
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

  hideSubmissions() {
    this._submissionsPanel.classList.add('hidden');
    this._submissionsList.innerHTML = '';
    this._submissionCount.textContent = '';
  }

  setCourses(courses) {
    this._attrCourse.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value       = '';
    placeholder.textContent = courses.length ? 'Select a course' : 'No courses found';
    this._attrCourse.append(placeholder);
    for (const c of courses) {
      const opt = document.createElement('option');
      opt.value       = String(c.id);
      opt.textContent = c.github_org ?? `Course ${c.id}`;
      this._attrCourse.append(opt);
    }
  }

  onCourseChange(fn) {
    this._attrCourse.addEventListener('change', () => fn(this._attrCourse.value));
  }

  setPeople(people) {
    this._attrStudent.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value       = '';
    placeholder.textContent = people.length ? 'Select a student' : 'No students with GitHub account';
    this._attrStudent.append(placeholder);
    for (const p of people) {
      const opt = document.createElement('option');
      opt.value       = p.github_user;
      opt.textContent = p.name ? `${p.name} (${p.github_user})` : p.github_user;
      this._attrStudent.append(opt);
    }
    this._attrStudent.disabled  = false;
    this._attrBtn.disabled      = true;
    this._attrStudent.onchange  = () => { this._attrBtn.disabled = !this._attrStudent.value; };
  }

  setCourseValue(id) {
    this._attrCourse.value = id;
  }

  onAttribution(fn) {
    this._attrForm.addEventListener('submit', e => {
      e.preventDefault();
      const username = this._attrStudent.value;
      if (username) fn(username);
    });
  }

  showAttributionSuccess(username) {
    this._attrSuccess.textContent = `Participation added for ${username}.`;
    this._attrSuccess.classList.remove('hidden');
    this._attrError.classList.add('hidden');
    this._attrStudent.value    = '';
    this._attrBtn.disabled     = true;
  }

  showAttributionError(msg) {
    this._attrError.textContent = msg;
    this._attrError.classList.remove('hidden');
    this._attrSuccess.classList.add('hidden');
  }

  clearAttributionFeedback() {
    this._attrSuccess.classList.add('hidden');
    this._attrError.classList.add('hidden');
  }
}
