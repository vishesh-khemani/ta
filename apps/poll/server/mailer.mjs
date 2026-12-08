export function buildCsv(counts, totalQuestions) {
  const rows = [['github_username', 'questions_answered', 'fraction_answered']];
  for (const [username, count] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const fraction = totalQuestions > 0 ? count / totalQuestions : 0;
    rows.push([username, String(count), fraction.toFixed(2)]);
  }
  return rows.map(r => r.join(',')).join('\n') + '\n';
}

export async function sendSessionReport({
  session, counts, totalQuestions, to,
  apiKey = process.env.RESEND_API_KEY,
  from = process.env.REPORT_FROM_EMAIL || 'polls@visheshk.org',
  fetchImpl = fetch,
}) {
  if (!apiKey) throw new Error('RESEND_API_KEY is required to send session reports');

  // Every answered question was asked, so the total can never be below any student's count.
  const total = Math.max(totalQuestions ?? 0, ...counts.values(), 0);
  const csv = buildCsv(counts, total);
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to,
      subject: `Poll session ${session.code} report (${counts.size} student${counts.size === 1 ? '' : 's'})`,
      text: `Session ${session.code} (started ${session.started_at}) ended.\n\nTotal questions: ${total}\n\nAttached: number of distinct questions each student answered, and the fraction of all questions they answered.`,
      attachments: [{
        filename: `poll-session-${session.code}.csv`,
        content: Buffer.from(csv, 'utf8').toString('base64'),
      }],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Resend API error ${res.status}: ${body}`);
  }
}
