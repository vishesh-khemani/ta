// Grader feedback for a student repo, read back from GitHub: grade posts it as
// reviews on the repo's "Feedback" PR (inline comments plus a review body with
// the score table). grade may open a new Feedback PR if the student closed the
// first one, so every PR with that title is included, plus the one recorded
// at accept time.
export function makePrFeedback(github) {
  return async (org, repo, prUrl) => {
    const numbers = new Set();
    const recorded = prUrl?.match(/\/pull\/(\d+)$/)?.[1];
    if (recorded) numbers.add(Number(recorded));
    for (const pr of await github.listPullRequests(org, repo, { state: 'all', perPage: 100 })) {
      if (pr.title === 'Feedback') numbers.add(pr.number);
    }

    const reviews = [];
    const comments = [];
    for (const number of numbers) {
      const [prReviews, prComments] = await Promise.all([
        github.listPullReviews(org, repo, number),
        github.listPullReviewComments(org, repo, number),
      ]);
      for (const r of prReviews) {
        if (!r.body_html?.trim()) continue;
        reviews.push({ id: r.id, user: r.user?.login ?? null, submittedAt: r.submitted_at, bodyHtml: r.body_html, url: r.html_url });
      }
      for (const c of prComments) {
        comments.push({
          id: c.id,
          path: c.path,
          // GitHub nulls `line` once the commented code has changed in the PR.
          line: c.line ?? c.original_line ?? null,
          outdated: c.line == null,
          user: c.user?.login ?? null,
          createdAt: c.created_at,
          bodyHtml: c.body_html,
          url: c.html_url,
        });
      }
    }
    reviews.sort((a, b) => (a.submittedAt < b.submittedAt ? 1 : -1));
    comments.sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0));
    return { reviews, comments };
  };
}
