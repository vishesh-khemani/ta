// In-memory only, including any answer.image_data photo uploads — never written to disk,
// cleared on clearSubmissions() (new question / session end).
let submissions = new Map(); // username → { username, answer, submitted_at }

// Tally of distinct questions each username has answered in the current session,
// rolled up from `submissions` each time it's cleared (i.e. each time a question closes).
let answerCounts = new Map(); // username → count
let questionCount = 0; // questions made live in the current session

export function clearSubmissions() {
  for (const username of submissions.keys()) {
    answerCounts.set(username, (answerCounts.get(username) ?? 0) + 1);
  }
  submissions = new Map();
}
export function addSubmission(username, answer) {
  submissions.set(username, { username, answer, submitted_at: new Date().toISOString() });
}
export function getSubmissions() { return Array.from(submissions.values()); }

export function getAnswerCounts() { return new Map(answerCounts); }
export function resetAnswerCounts() { answerCounts = new Map(); questionCount = 0; }
export function recordQuestion() { questionCount += 1; }
export function getQuestionCount() { return questionCount; }
