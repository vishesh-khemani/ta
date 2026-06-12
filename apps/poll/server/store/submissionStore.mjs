let submissions = new Map(); // username → { username, answer, submitted_at }

export function clearSubmissions() { submissions = new Map(); }
export function addSubmission(username, answer) {
  submissions.set(username, { username, answer, submitted_at: new Date().toISOString() });
}
export function getSubmissions() { return Array.from(submissions.values()); }
