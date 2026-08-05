function validateAnswer(body, questionType) {
  if (questionType === 'multiple-choice') {
    if (typeof body.choice_index !== 'number' || !Number.isInteger(body.choice_index) || body.choice_index < 0) {
      return 'choice_index must be a non-negative integer';
    }
  } else if (questionType === 'coding') {
    const hasText = typeof body.response_text === 'string' && body.response_text.trim().length > 0;
    if (!hasText) {
      return 'response_text is required';
    }
  } else {
    const hasText  = typeof body.response_text === 'string' && body.response_text.trim().length > 0;
    const hasImage = typeof body.image_data === 'string' && body.image_data.startsWith('data:image/');
    if (!hasText && !hasImage) {
      return 'response_text or image_data is required';
    }
  }
  return null;
}

export class SubmissionHandler {
  constructor({ getSubmissions, addSubmission, getLiveQuestion, getSession, adminUsernames = new Set() }) {
    this._getSubmissions  = getSubmissions;
    this._addSubmission   = addSubmission;
    this._getLiveQuestion = getLiveQuestion;
    this._getSession      = getSession;
    this._admins          = adminUsernames;
  }

  handleGet() {
    return (req, res) => {
      const username = req.user?.github_username;
      if (!username) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'unauthorized' }));
      }

      const isAdmin = this._admins.size === 0 || this._admins.has(username);
      const all = this._getSubmissions();
      const submissions = isAdmin ? all : all.filter(s => s.username === username);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ submissions, question: this._getLiveQuestion() }));
    };
  }

  handlePost() {
    return async (req, res) => {
      const username = req.user?.github_username;
      if (!username) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'unauthorized' }));
      }

      if (!this._getSession()) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'no_active_session' }));
      }

      const liveQuestion = this._getLiveQuestion();
      if (!liveQuestion) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'no_live_question' }));
      }

      let raw = '';
      for await (const chunk of req) raw += chunk;

      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid_body' }));
      }

      const err = validateAnswer(body, liveQuestion.question.type);
      if (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid_answer', details: err }));
      }

      const answer = liveQuestion.question.type === 'multiple-choice'
        ? { choice_index: body.choice_index }
        : {
            ...(typeof body.response_text === 'string' && body.response_text.trim() ? { response_text: body.response_text.trim() } : {}),
            ...(typeof body.image_data === 'string' && body.image_data.startsWith('data:image/') ? { image_data: body.image_data } : {}),
          };

      this._addSubmission(username, answer);
      const submission = { username, answer, submitted_at: new Date().toISOString() };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ submission }));
    };
  }
}
