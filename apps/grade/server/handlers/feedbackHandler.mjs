import { fileScore, totalMax } from '../../public/scoring.js';

// Parse a unified diff patch and return the Set of RIGHT-side (head) line numbers visible in the diff.
export function parseDiffRightLines(patch) {
  if (!patch) return new Set();
  const visible = new Set();
  let newLine = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) {
      const m = line.match(/@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) newLine = parseInt(m[1], 10);
    } else if (line.startsWith('+')) {
      visible.add(newLine++);
    } else if (line.startsWith('-')) {
      // deletion — LEFT side only, newLine unchanged
    } else if (line.startsWith(' ')) {
      visible.add(newLine++); // context line visible on both sides
    }
  }
  return visible;
}

// Returns { body: string, inlineComments: [{path, line, side, body}] }.
// inlineComments contains comments whose lines appear in the PR diff (diffLinesByFile).
// Comments on lines not in the diff go into the review body under "Additional Comments".
// diffLinesByFile: Map<filePath, Set<lineNumber>> | null (null = all comments go to body)
// filePointsMap: Map<filePath, { total_points, extra_credit }>
// gradedBy: GitHub login of the grader posting the review. Reviews are posted
// with the server's token, so this is how students see who graded them.
export function buildFeedbackReview(allComments, newComments, filePointsMap, lastPushedAt, includeScoreTable, diffLinesByFile, gradedBy = null) {
  const isFirstPush = lastPushedAt == null;
  const configuredFiles = [...filePointsMap.keys()].sort();
  let md = isFirstPush ? '## Grading Feedback\n\n' : '## Updated Grading Feedback\n\n';
  // No "@": a mention would notify the grader on every review they post.
  if (gradedBy) md += `_Graded by ${gradedBy}_\n\n`;

  if (includeScoreTable) {
    let totalEarned = 0, extraEarned = 0;
    const fileRows = [];
    for (const fp of configuredFiles) {
      const points = filePointsMap.get(fp);
      const delta = (allComments[fp] ?? []).reduce((s, c) => s + (c.points ?? 0), 0);
      const earned = fileScore(points, delta);
      totalEarned += earned;
      if (points.extra_credit) extraEarned += earned;
      const label = points.extra_credit ? `${fp.split('/').pop()} (extra credit)` : fp.split('/').pop();
      fileRows.push(`| ${label} | ${earned}/${points.total_points} |`);
    }
    md += '### Points Summary\n';
    if (fileRows.length === 0) {
      md += '_No scored files configured._\n';
    } else {
      md += '| File | Points |\n| --- | --- |\n' + fileRows.join('\n') + '\n';
      md += `| **Total** | **${totalEarned}/${totalMax([...filePointsMap.values()])}** |\n`;
      if (extraEarned > 0) md += `\n_Total includes ${extraEarned} extra-credit point${extraEarned === 1 ? '' : 's'}._\n`;
    }
    md += '\n';
  }

  const commentsToShow = newComments ?? allComments;
  const allFiles = [...new Set([...configuredFiles, ...Object.keys(commentsToShow)])].sort();
  const filesWithComments = allFiles.filter(fp => (commentsToShow[fp] ?? []).length > 0);

  const inlineComments = [];
  const bodyOnlyByFile = {};

  for (const fp of filesWithComments) {
    const diffLines = diffLinesByFile?.get(fp) ?? null;
    for (const c of [...commentsToShow[fp]].sort((a, b) => a.line_number - b.line_number)) {
      const ptsLabel = c.points != null ? ` (${c.points >= 0 ? '+' : ''}${c.points} pts)` : '';
      if (diffLines?.has(c.line_number)) {
        inlineComments.push({ path: fp, line: c.line_number, side: 'RIGHT', body: `${c.body}${ptsLabel}` });
      } else {
        if (!bodyOnlyByFile[fp]) bodyOnlyByFile[fp] = [];
        bodyOnlyByFile[fp].push({ line_number: c.line_number, body: c.body, ptsLabel });
      }
    }
  }

  const bodyOnlyFiles = Object.keys(bodyOnlyByFile).sort();
  const sinceLabel = !isFirstPush ? ` _(new/updated since ${new Date(lastPushedAt).toLocaleString()})_` : '';

  if (bodyOnlyFiles.length > 0) {
    const sectionLabel = inlineComments.length > 0 ? 'Additional Comments' : 'Comments';
    md += `### ${sectionLabel}${sinceLabel}\n`;
    md += inlineComments.length > 0 ? '_Comments on lines not visible in this diff:_\n' : '';
    for (const fp of bodyOnlyFiles) {
      md += `\n#### \`${fp}\`\n`;
      for (const { line_number, body, ptsLabel } of bodyOnlyByFile[fp]) {
        md += `**Line ${line_number}** — ${body}${ptsLabel}\n\n`;
      }
    }
  } else if (filesWithComments.length === 0) {
    md += `### Comments${sinceLabel}\n_No comments recorded._\n`;
  }

  return { body: md, inlineComments };
}

export class FeedbackHandler {
  constructor({ hwUrl, githubToken, cookiePat, commentStore }) {
    this._hwUrl = hwUrl;
    this._githubToken = githubToken;
    this._cookiePat = cookiePat;
    this._commentStore = commentStore;
  }

  list() {
    return (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/feedback$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;

      const allComments = this._commentStore.getAllCommentsByRepo(courseId, assignmentId);
      const rawPushes = this._commentStore.getFeedbackPushes(courseId, assignmentId);
      const pushMap = new Map(rawPushes.map(p => [p.repo, p]));

      const repoComments = {};
      for (const c of allComments) {
        if (!repoComments[c.repo]) repoComments[c.repo] = [];
        repoComments[c.repo].push(c);
      }

      const pushes = Object.keys(repoComments).map(repo => {
        const push = pushMap.get(repo) ?? null;
        const pushedAt = push?.pushed_at ?? null;
        const norm = pushedAt ? pushedAt.replace('T', ' ').slice(0, 19) : null;
        const has_unposted = repoComments[repo].some(c =>
          norm === null || c.sc_created_at > norm || c.gc_updated_at > norm
        );
        return { repo, pushed_at: pushedAt, review_url: push?.review_url ?? null, pr_number: push?.pr_number ?? null, has_unposted };
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ pushes }));
    };
  }

  getStatus() {
    return (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/feedback$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repoParam] = m;
      const repo = decodeURIComponent(repoParam);
      const push = this._commentStore.getFeedbackPush(courseId, assignmentId, repo);
      const allComments = this._commentStore.getAllCommentsByRepo(courseId, assignmentId);
      const repoComments = allComments.filter(c => c.repo === repo);
      const norm = push?.pushed_at ? push.pushed_at.replace('T', ' ').slice(0, 19) : null;
      const has_unposted = repoComments.length > 0 && repoComments.some(c =>
        norm === null || c.sc_created_at > norm || c.gc_updated_at > norm
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ push: push ? { ...push, has_unposted } : null, has_unposted }));
    };
  }

  pushFeedback() {
    return async (req, res) => {

      if (!this._githubToken) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'GITHUB_TOKEN not configured' }));
        return;
      }

      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/feedback$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;

      let body;
      try { body = await readBody(req); } catch { body = {}; }
      const requestedRepos = Array.isArray(body.repos) && body.repos.length > 0 ? body.repos : null;
      const includePointsTable = body.includePointsTable !== false;

      const token = this._extractToken(req);
      const authHeader = token ? { Authorization: `Bearer ${token}` } : {};

      let course, assignments;
      try {
        const [courseRes, assignmentsRes] = await Promise.all([
          fetch(`${this._hwUrl}/api/courses/${courseId}`, { headers: authHeader }),
          fetch(`${this._hwUrl}/api/courses/${courseId}/assignments`, { headers: authHeader }),
        ]);
        if (!courseRes.ok) throw new Error('Failed to fetch course');
        if (!assignmentsRes.ok) throw new Error('Failed to fetch assignments');
        ({ course } = await courseRes.json());
        ({ assignments } = await assignmentsRes.json());
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }

      const assignment = assignments.find(a => String(a.id) === assignmentId);
      if (!assignment) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Assignment not found' }));
        return;
      }

      const { github_org: org } = course;
      if (!org) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Course has no github_org' }));
        return;
      }

      const allCommentRows = this._commentStore.getAllCommentsByRepo(courseId, assignmentId);
      const filePointsRows = this._commentStore.getFilePoints(courseId, assignmentId);
      const feedbackPushRows = this._commentStore.getFeedbackPushes(courseId, assignmentId);

      const filePointsMap = new Map(filePointsRows.map(fp => [fp.file_path, fp]));
      const lastPushByRepo = new Map(feedbackPushRows.map(r => [r.repo, { pushed_at: r.pushed_at, pr_number: r.pr_number }]));

      function groupByFile(rows) {
        const map = {};
        for (const c of rows) {
          if (!map[c.file_path]) map[c.file_path] = [];
          map[c.file_path].push({ body: c.body, points: c.points, line_number: c.line_number });
        }
        return map;
      }

      const allByRepo = {};
      for (const c of allCommentRows) {
        if (!allByRepo[c.repo]) allByRepo[c.repo] = {};
        if (!allByRepo[c.repo][c.file_path]) allByRepo[c.repo][c.file_path] = [];
        allByRepo[c.repo][c.file_path].push({ body: c.body, points: c.points, line_number: c.line_number });
      }

      const targetRepos = requestedRepos ?? [...new Set(allCommentRows.map(c => c.repo))];

      const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

      const settled = await Promise.allSettled(
        targetRepos.map(async (repo) => {
          const push = lastPushByRepo.get(repo) ?? null;
          const lastPushedAt = push?.pushed_at ?? null;

          const prNumber = await this._ensureFeedbackPR(org, repo, push?.pr_number ?? null);
          if (!prNumber) {
            return { repo, status: 'skipped', reason: 'no Feedback PR found and none could be opened' };
          }

          let newComments = null;
          if (lastPushedAt != null) {
            const normalizedLastPush = lastPushedAt.replace('T', ' ').slice(0, 19);
            const deltaRows = allCommentRows.filter(c =>
              c.repo === repo &&
              (c.sc_created_at > normalizedLastPush || c.gc_updated_at > normalizedLastPush)
            );
            newComments = groupByFile(deltaRows);
            if (Object.keys(newComments).length === 0) {
              return { repo, status: 'skipped', reason: 'no new comments since last push' };
            }
          }

          let diffLinesByFile = null;
          try {
            const filesRes = await fetch(
              `https://api.github.com/repos/${org}/${repo}/pulls/${prNumber}/files?per_page=100`,
              { headers: this._ghHeaders() }
            );
            if (filesRes.ok) {
              const prFiles = await filesRes.json();
              diffLinesByFile = new Map(prFiles.map(f => [f.filename, parseDiffRightLines(f.patch)]));
            }
          } catch { /* non-fatal: all comments fall back to review body */ }

          const { body: reviewBody, inlineComments } = buildFeedbackReview(
            allByRepo[repo] ?? {},
            newComments,
            filePointsMap,
            lastPushedAt,
            includePointsTable && filePointsMap.size > 0,
            diffLinesByFile,
            req.user?.github_username ?? null
          );

          const reviewRes = await fetch(
            `https://api.github.com/repos/${org}/${repo}/pulls/${prNumber}/reviews`,
            {
              method: 'POST',
              headers: { ...this._ghHeaders(), 'Content-Type': 'application/json' },
              body: JSON.stringify({ body: reviewBody, event: 'COMMENT', comments: inlineComments }),
            }
          );
          if (!reviewRes.ok) {
            const errBody = await reviewRes.json().catch(() => ({}));
            throw new Error(`GitHub API ${reviewRes.status}: ${errBody.message ?? reviewRes.statusText}`);
          }
          const review = await reviewRes.json();
          const reviewUrl = review.html_url ?? null;

          this._commentStore.recordFeedbackPush(courseId, assignmentId, repo, now, reviewUrl, prNumber);

          return { repo, status: 'pushed', url: reviewUrl };
        })
      );

      const results = settled.map((r, i) =>
        r.status === 'fulfilled' ? r.value
          : { repo: targetRepos[i], status: 'failed', error: r.reason?.message ?? String(r.reason) }
      );

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ results }));
    };
  }

  // Returns the number of an open Feedback PR, reopening one if needed. Students
  // have push access and sometimes merge the Feedback PR, which closes it for good,
  // so a stored PR number is only reused while that PR is still open.
  async _ensureFeedbackPR(org, repo, storedPrNumber) {
    if (storedPrNumber && await this._isPROpen(org, repo, storedPrNumber)) return storedPrNumber;
    return (await this._findFeedbackPR(org, repo)) ?? (await this._createFeedbackPR(org, repo));
  }

  async _isPROpen(org, repo, prNumber) {
    const res = await fetch(`https://api.github.com/repos/${org}/${repo}/pulls/${prNumber}`, { headers: this._ghHeaders() });
    if (!res.ok) return false;
    return (await res.json()).state === 'open';
  }

  // Mirrors the PR the hw app opens at accept time: default branch -> questions.
  // Returns null if GitHub refuses (e.g. 422 when the student has pushed nothing new).
  async _createFeedbackPR(org, repo) {
    const repoRes = await fetch(`https://api.github.com/repos/${org}/${repo}`, { headers: this._ghHeaders() });
    if (!repoRes.ok) return null;
    const { default_branch: head } = await repoRes.json();
    const res = await fetch(`https://api.github.com/repos/${org}/${repo}/pulls`, {
      method: 'POST',
      headers: { ...this._ghHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Feedback', head, base: 'questions', body: 'Submission PR for instructor and TA review.' }),
    });
    if (!res.ok) return null;
    return (await res.json()).number;
  }

  async _findFeedbackPR(org, repo) {
    let page = 1;
    while (page <= 5) {
      const res = await fetch(
        `https://api.github.com/repos/${org}/${repo}/pulls?state=open&per_page=100&page=${page}`,
        { headers: this._ghHeaders() }
      );
      if (!res.ok) return null;
      const prs = await res.json();
      const pr = prs.find(p => p.title === 'Feedback');
      if (pr) return pr.number;
      if (prs.length < 100) break;
      page++;
    }
    return null;
  }

  _ghHeaders() {
    return {
      Authorization: `Bearer ${this._githubToken}`,
      'User-Agent': 'grade-app',
      Accept: 'application/vnd.github+json',
    };
  }

  _extractToken(req) {
    return (req.headers.authorization ?? '').match(/^Bearer\s+(.+)$/i)?.[1]
      ?? (req.headers.cookie ?? '').match(this._cookiePat)?.[1]
      ?? null;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
