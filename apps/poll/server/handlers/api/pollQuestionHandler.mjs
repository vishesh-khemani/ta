const VALID_TYPES = new Set(['multiple-choice', 'open-ended', 'coding']);
const MAX_MINUTES = 180;

function validate(body) {
  if (!VALID_TYPES.has(body.type)) {
    return 'type must be "multiple-choice", "open-ended", or "coding"';
  }
  if (typeof body.question_text !== 'string' || !body.question_text.trim()) {
    return 'question_text must be a non-empty string';
  }
  if (body.type === 'multiple-choice') {
    if (!Array.isArray(body.choices) || body.choices.length < 2) {
      return 'multiple-choice requires at least 2 choices';
    }
    if (body.choices.some(c => typeof c !== 'string' || !c.trim())) {
      return 'all choices must be non-empty strings';
    }
    if (body.multi_select !== undefined && typeof body.multi_select !== 'boolean') {
      return 'multi_select must be a boolean';
    }
  }
  if (body.minutes !== undefined &&
      (typeof body.minutes !== 'number' || !(body.minutes > 0) || body.minutes > MAX_MINUTES)) {
    return `minutes must be a number greater than 0 and at most ${MAX_MINUTES}`;
  }
  if (body.type === 'coding') {
    if (typeof body.language !== 'string' || !body.language.trim()) {
      return 'coding requires a non-empty language';
    }
    if (body.starter_code !== undefined && typeof body.starter_code !== 'string') {
      return 'starter_code must be a string';
    }
  }
  return null;
}

export class PollQuestionHandler {
  constructor({ getLiveQuestion, setLiveQuestion, adminUsernames = new Set(), getSession = () => null, startSession = () => {}, clearSubmissions = () => {} }) {
    this._get              = getLiveQuestion;
    this._set              = setLiveQuestion;
    this._admins           = adminUsernames;
    this._getSession       = getSession;
    this._startSession     = startSession;
    this._clearSubmissions = clearSubmissions;
  }

  handleGet() {
    return (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ liveQuestion: this._get() }));
    };
  }

  handleDelete() {
    return (req, res) => {
      if (this._admins.size > 0) {
        if (!req.user || !this._admins.has(req.user.github_username)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'forbidden' }));
        }
      }
      this._set(null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ liveQuestion: null }));
    };
  }

  handlePost() {
    return async (req, res) => {
      if (this._admins.size > 0) {
        if (!req.user || !this._admins.has(req.user.github_username)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'forbidden' }));
        }
      }

      if (!this._getSession()) {
        this._startSession();
      }

      let raw = '';
      for await (const chunk of req) raw += chunk;

      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        console.debug('[poll-question] invalid JSON body');
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid_body' }));
      }
      console.debug('[poll-question] body received', { type: body.type });

      const details = validate(body);
      if (details) {
        console.debug('[poll-question] validation failed', details);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid_question', details }));
      }

      const question = { type: body.type, question_text: body.question_text.trim() };
      if (body.type === 'multiple-choice') {
        question.choices = body.choices;
        if (body.multi_select) question.multi_select = true;
      }
      if (body.type === 'coding') {
        question.language = body.language.trim();
        if (body.starter_code) question.starter_code = body.starter_code;
      }

      const now = Date.now();
      const entry = {
        question,
        set_by:          body.set_by          ?? null,
        set_by_username: body.set_by_username ?? null,
        set_at:          new Date(now).toISOString(),
      };
      // Time estimate for answering: the admin page counts down to ends_at
      if (body.minutes !== undefined) {
        entry.minutes = body.minutes;
        entry.ends_at = new Date(now + body.minutes * 60000).toISOString();
      }

      console.debug('[poll-question] setting live question', { type: entry.question.type, set_at: entry.set_at });
      this._set(entry);
      this._clearSubmissions();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ liveQuestion: entry }));
    };
  }
}
