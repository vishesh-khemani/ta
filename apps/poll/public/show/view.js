import { renderUserBadge } from '/user.js';

export class PollView {
  constructor() {
    this.waitingEl       = document.getElementById('waiting-state');
    this.questionEl      = document.getElementById('question-state');
    this.questionText    = document.getElementById('question-text');
    this.choicesList     = document.getElementById('choices-list');
    this.starterCode     = document.getElementById('starter-code');
    this.starterCodeText = document.getElementById('starter-code-text');
    this.errorEl         = document.getElementById('error-message');
    this.userBadge       = document.getElementById('user-badge');
  }

  setUser(user) {
    renderUserBadge(this.userBadge, user);
    this.userBadge.classList.remove('hidden');
  }

  showWaiting() {
    this._setVisible(this.waitingEl);
  }

  showQuestion(question) {
    this.questionText.innerHTML = DOMPurify.sanitize(marked.parse(question.question_text));

    if (question.type === 'multiple-choice') {
      this.choicesList.innerHTML = '';
      question.choices.forEach((text, i) => {
        const li     = document.createElement('li');
        li.className = 'choice-item';

        const label  = document.createElement('label');
        const marker = document.createElement('span');
        marker.className   = 'choice-marker';
        marker.textContent = String.fromCharCode(65 + i) + '.';

        const span         = document.createElement('span');
        span.textContent   = text;

        label.append(marker, span);
        li.append(label);
        this.choicesList.append(li);
      });
      this.choicesList.classList.remove('hidden');
      this.starterCode.classList.add('hidden');
    } else if (question.type === 'coding' && question.starter_code) {
      this.choicesList.classList.add('hidden');
      this.starterCodeText.textContent = question.starter_code;
      this.starterCode.classList.remove('hidden');
    } else {
      this.choicesList.classList.add('hidden');
      this.starterCode.classList.add('hidden');
    }

    this._setVisible(this.questionEl);
  }

  showError(msg) {
    this.errorEl.textContent = msg;
    this.errorEl.classList.remove('hidden');
  }

  _setVisible(el) {
    for (const s of [this.waitingEl, this.questionEl]) {
      s.classList.toggle('hidden', s !== el);
    }
  }
}
