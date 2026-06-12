export class PollModel {
  constructor() {
    this.question = null;
    this.error = null;
  }

  load() {
    const q = new URLSearchParams(location.search).get('q');
    if (!q) return;
    try {
      const padded = q.replace(/-/g, '+').replace(/_/g, '/');
      const padding = padded.length % 4 ? '='.repeat(4 - padded.length % 4) : '';
      const { type, question_text, choices, language, starter_code } = JSON.parse(
        atob(padded + padding)
      );
      if (!question_text?.trim()) { this.error = 'Invalid question: missing question text.'; return; }
      if (type === 'open-ended') {
        this.question = { type: 'open-ended', question_text: question_text.trim() };
      } else if (type === 'coding' && language) {
        this.question = { type: 'coding', question_text: question_text.trim(), language, starter_code: starter_code ?? '' };
      } else if (Array.isArray(choices) && choices.length >= 2) {
        this.question = { type: 'multiple-choice', question_text: question_text.trim(), choices };
      } else {
        this.error = `Invalid question: unrecognized type "${type}".`;
      }
    } catch {
      this.error = 'Invalid question: could not decode the q parameter.';
    }
  }
}
