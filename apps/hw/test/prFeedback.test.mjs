import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePrFeedback } from '../server/prFeedback.mjs';

function fakeGithub() {
  const calls = [];
  return {
    calls,
    async listPullRequests(org, repo, opts) {
      calls.push(['pulls', org, repo, opts.state]);
      return [{ number: 1, title: 'Feedback' }, { number: 4, title: 'Feedback' }, { number: 5, title: 'Other' }];
    },
    async listPullReviews(org, repo, n) {
      calls.push(['reviews', n]);
      return n === 1
        ? [{ id: 10, user: { login: 'ta' }, submitted_at: '2026-11-01T00:00:00Z', body_html: '<p>Graded</p>', html_url: 'u10' },
           { id: 11, user: { login: 'ta' }, submitted_at: '2026-11-02T00:00:00Z', body_html: '' }]
        : [{ id: 12, user: { login: 'prof' }, submitted_at: '2026-11-03T00:00:00Z', body_html: '<p>Later</p>', html_url: 'u12' }];
    },
    async listPullReviewComments(org, repo, n) {
      calls.push(['comments', n]);
      return n === 1
        ? [{ id: 20, path: 'src/Q1.java', line: 3, original_line: 3, user: { login: 'ta' }, created_at: 't', body_html: '<p>-1 off by one</p>', html_url: 'u20' },
           { id: 21, path: 'src/A.java', line: null, original_line: 7, user: { login: 'ta' }, created_at: 't', body_html: '<p>old</p>', html_url: 'u21' }]
        : [];
    },
  };
}

test('collects reviews and inline comments from every Feedback PR', async () => {
  const gh = fakeGithub();
  const { reviews, comments } = await makePrFeedback(gh)('org', 'hw1-alice', 'https://github.com/org/hw1-alice/pull/1');
  assert.deepEqual(gh.calls.filter(c => c[0] === 'reviews').map(c => c[1]).sort(), [1, 4]);
  assert.deepEqual(reviews.map(r => r.id), [12, 10]); // newest first, empty bodies dropped
  assert.deepEqual(comments.map(c => [c.path, c.line, c.outdated]), [
    ['src/A.java', 7, true],
    ['src/Q1.java', 3, false],
  ]);
  assert.equal(comments[1].bodyHtml, '<p>-1 off by one</p>');
});
