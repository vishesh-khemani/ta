import { renderUserBadge } from '/user.js';
import { fileScore, totalMax as maxOf } from '/scoring.js';

export class StudentView {
  constructor() {
    this._content = document.getElementById('content');
    this._userBadge = document.getElementById('user-badge');
    this._pageTitle = document.getElementById('page-title');
    this._repoSubtitle = document.getElementById('repo-subtitle');
    this._backLink = document.getElementById('back-link');
    this._sectionAborts = new Map();
    this._wireFileSectionResizer();
  }

  _wireFileSectionResizer() {
    document.addEventListener('mousedown', e => {
      if (!e.target.closest('.file-section-resizer')) return;
      e.preventDefault();
      const root = document.documentElement;
      const style = getComputedStyle(root);
      const startX = e.clientX;
      const startY = e.clientY;
      const startH = parseFloat(style.getPropertyValue('--panel-h')) || 320;
      const startW = parseFloat(style.getPropertyValue('--section-w')) || 500;
      const onMove = ev => {
        root.style.setProperty('--panel-h', `${Math.max(80, startH + (ev.clientY - startY))}px`);
        root.style.setProperty('--section-w', `${Math.max(200, startW + (ev.clientX - startX))}px`);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  setTitle(githubUser, repo, org) {
    this._org = org ?? null;
    this._repo = repo;
    document.title = `${githubUser} - Grade`;
    this._pageTitle.textContent = githubUser;
    const repoLink = org
      ? `<a href="https://github.com/${escapeHtml(org)}/${escapeHtml(repo)}" target="_blank" rel="noreferrer" class="repo-gh-link">${escapeHtml(repo)}</a>`
      : escapeHtml(repo);
    this._repoSubtitle.innerHTML = `<span class="student-github-user">@${escapeHtml(githubUser)}</span> &middot; ${repoLink}`;
  }

  setBackLink(courseId, assignmentId, courseName, assignmentName) {
    if (this._backLink) {
      this._backLink.href = `/assignment/?courseId=${courseId}&id=${assignmentId}`;
      this._backLink.textContent = `← ${courseName} / ${assignmentName}`;
    }
  }

  renderLoading() {
    this._content.innerHTML = '<p>Loading...</p>';
  }

  renderError(msg) {
    this._content.innerHTML = `<p class="error-msg">${escapeHtml(msg)}</p>`;
  }

  renderNotCloned(onClone) {
    this._content.innerHTML = `
      <div class="not-cloned">
        <p>Repo not cloned yet.</p>
        <button id="clone-btn" class="clone-btn">Clone Repo</button>
        <div id="clone-error"></div>
      </div>
    `;
    document.getElementById('clone-btn').addEventListener('click', onClone);
  }

  renderCloning() {
    const btn = document.getElementById('clone-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Cloning...'; }
  }

  renderCloneError(msg) {
    const btn = document.getElementById('clone-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Clone Repo'; }
    const el = document.getElementById('clone-error');
    if (el) el.innerHTML = `<p class="error-msg" style="margin-top:8px">${escapeHtml(msg)}</p>`;
  }

  setClonedAt(clonedAt, onReclone) {
    const controls = document.getElementById('action-controls');
    if (!clonedAt) {
      if (controls) controls.hidden = true;
      return;
    }
    if (controls) controls.hidden = false;
    const cloneContent = document.getElementById('clone-row-content');
    if (cloneContent) {
      cloneContent.innerHTML = `<button id="reclone-btn" class="action-btn reclone-btn">Reclone</button><span class="cloned-at-ts">Cloned ${escapeHtml(formatTimestamp(clonedAt))}</span>`;
      document.getElementById('reclone-btn').addEventListener('click', onReclone);
    }
    const feedbackContent = document.getElementById('feedback-row-content');
    if (feedbackContent) {
      feedbackContent.innerHTML = `<button id="post-feedback-btn" class="action-btn post-feedback-btn">Post Feedback</button><label class="points-table-opt"><input type="checkbox" id="include-points-table" checked> Include points table</label><span id="last-feedback-ts" class="last-feedback-ts"></span><span id="feedback-status" class="feedback-status"></span>`;
    }
  }

  setLastFeedbackPush(push, hasUnposted) {
    const el = document.getElementById('last-feedback-ts');
    if (!el) return;
    const unposted = hasUnposted ?? push?.has_unposted ?? false;
    if (!push && !unposted) { el.innerHTML = ''; return; }
    let html = '';
    if (unposted) {
      const ts = push?.pushed_at ? `Last posted ${escapeHtml(formatTimestamp(push.pushed_at))}` : 'Never posted';
      html += `<span class="feedback-unposted" title="Has unposted comments">&#9679; ${ts}</span>`;
    } else {
      html += `Last posted ${escapeHtml(formatTimestamp(push.pushed_at))}`;
    }
    if (push?.pr_number && this._org && this._repo) {
      const prUrl = `https://github.com/${encodeURIComponent(this._org)}/${encodeURIComponent(this._repo)}/pull/${push.pr_number}`;
      html += ` <a href="${escapeHtml(prUrl)}" target="_blank" rel="noreferrer" class="repo-gh-link">PR #${push.pr_number}</a>`;
    }
    el.innerHTML = html;
  }

  onPostFeedbackClick(handler) {
    const btn = document.getElementById('post-feedback-btn');
    if (btn) btn.addEventListener('click', () => handler(document.getElementById('include-points-table')?.checked ?? true));
  }

  renderPostingFeedback() {
    const btn = document.getElementById('post-feedback-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Posting...'; }
    const el = document.getElementById('feedback-status');
    if (el) el.innerHTML = '';
  }

  renderFeedbackResult(result) {
    const btn = document.getElementById('post-feedback-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Post Feedback'; }
    const el = document.getElementById('feedback-status');
    if (!el) return;
    if (result.status === 'pushed') {
      const urlHtml = result.url ? ` <a href="${escapeHtml(result.url)}" target="_blank" rel="noreferrer">View review</a>` : '';
      el.innerHTML = `<span class="feedback-result-msg">Feedback posted.${urlHtml}</span>`;
    } else if (result.status === 'skipped') {
      el.innerHTML = `<span class="feedback-result-msg" style="color:#6b7280">Skipped: ${escapeHtml(result.reason ?? 'no new comments')}</span>`;
    } else {
      el.innerHTML = `<span class="error-msg">${escapeHtml(result.error ?? 'Push failed')}</span>`;
    }
  }

  renderFeedbackError(msg) {
    const btn = document.getElementById('post-feedback-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Post Feedback'; }
    const el = document.getElementById('feedback-status');
    if (el) el.innerHTML = `<span class="error-msg">${escapeHtml(msg)}</span>`;
  }

  renderRecloning() {
    const btn = document.getElementById('reclone-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Cloning...'; }
  }

  renderTestResults(result, onRunTests) {
    const testsContent = document.getElementById('tests-row-content');
    if (testsContent) {
      const summary = result
        ? `<span class="${testSummaryClass(result)}">${testSummaryText(result)}</span><span class="test-ran-at">${escapeHtml(formatTimestamp(result.ran_at))}</span>`
        : `<span class="test-none">No test results.</span>`;
      testsContent.innerHTML = `<button id="run-tests-btn" class="action-btn run-tests-btn">Run Tests</button>${summary}`;
      document.getElementById('run-tests-btn').addEventListener('click', onRunTests);
    }
    const el = document.getElementById('test-results');
    if (!el) return;
    if (result?.run_error) {
      el.innerHTML = `<pre class="test-run-error-msg">${escapeHtml(result.run_error)}</pre>`;
    } else if ((result?.packages ?? []).length > 0) {
      el.innerHTML = `<div class="test-hierarchy">${renderTestHierarchy(result.packages)}</div>`;
    } else {
      el.innerHTML = '';
    }
  }

  renderTestRunning() {
    const btn = document.getElementById('run-tests-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Running...'; }
  }

  renderTestRunError(msg) {
    const btn = document.getElementById('run-tests-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Run Tests'; }
    const testsContent = document.getElementById('tests-row-content');
    if (testsContent) {
      const errEl = testsContent.querySelector('.test-run-error') ?? Object.assign(document.createElement('span'), { className: 'test-run-error error-msg' });
      errEl.textContent = msg;
      if (!errEl.parentNode) testsContent.appendChild(errEl);
    }
  }

  renderScoresSummary(filePointsMap, scores, repo, onFileClick, commentCounts = []) {
    const el = document.getElementById('scores-summary');
    if (!el) return;
    if (!filePointsMap || filePointsMap.size === 0) {
      el.innerHTML = '';
      return;
    }
    const deltaMap = new Map();
    for (const s of scores) {
      if (s.repo === repo) deltaMap.set(s.file_path, s.delta ?? 0);
    }
    const commentedFiles = new Set(commentCounts.filter(c => c.repo === repo).map(c => c.file_path));
    const totalMax = maxOf([...filePointsMap.values()]);
    let totalScore = 0;
    const rows = [];
    for (const [filePath, points] of [...filePointsMap.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const score = fileScore(points, deltaMap.get(filePath) ?? 0);
      totalScore += score;
      rows.push({ filePath, score, maxPts: points.total_points, extraCredit: points.extra_credit });
    }
    const rowsHtml = rows.map(({ filePath, score, maxPts, extraCredit }) => {
      const cls = extraCredit ? 'summary-score-ec' : score < maxPts ? 'summary-score-low' : 'summary-score-full';
      const ecTag = extraCredit ? ' <span class="ec-tag" title="Extra credit: starts at 0, adds to the total without raising the max">EC</span>' : '';
      const fileCell = onFileClick
        ? `<td class="summary-file summary-file-link" data-path="${escapeHtml(filePath)}" title="${escapeHtml(filePath)}">${escapeHtml(filePath)}${ecTag}</td>`
        : `<td class="summary-file" title="${escapeHtml(filePath)}">${escapeHtml(filePath)}${ecTag}</td>`;
      const dot = commentedFiles.has(filePath) ? `<span class="has-comments-dot" title="Has comments">&#9679;</span>` : '';
      return `<tr>${fileCell}<td class="summary-score ${cls}">${score} / ${maxPts}${dot}</td></tr>`;
    }).join('');
    const totalCls = totalScore < totalMax ? 'summary-score-low' : 'summary-score-full';
    el.innerHTML = `<table class="scores-table">
      <thead><tr><th class="summary-file-hdr">File</th><th class="summary-score-hdr">Score</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot><tr>
        <td class="summary-total-label">Total</td>
        <td class="summary-score summary-total ${totalCls}">${totalScore} / ${totalMax}</td>
      </tr></tfoot>
    </table>`;
    if (onFileClick) {
      el.querySelector('tbody').addEventListener('click', e => {
        const td = e.target.closest('[data-path]');
        if (td) onFileClick(td.dataset.path);
      });
    }
  }

  renderCommentsSection(onLoad) {
    const el = document.getElementById('all-comments');
    if (!el) return;
    el.innerHTML = `<details class="all-comments-details">
      <summary>Comments</summary>
      <div class="all-comments-body"><span class="all-comments-empty">Loading...</span></div>
    </details>`;
    let loaded = false;
    el.querySelector('details').addEventListener('toggle', async e => {
      if (!e.target.open || loaded) return;
      loaded = true;
      const body = el.querySelector('.all-comments-body');
      try {
        const comments = await onLoad();
        this._renderCommentsBody(body, comments);
      } catch {
        body.innerHTML = '<span class="all-comments-empty">Failed to load comments.</span>';
      }
    });
  }

  _renderCommentsBody(body, comments) {
    if (comments.length === 0) {
      body.innerHTML = '<span class="all-comments-empty">No comments.</span>';
      return;
    }
    const byFile = new Map();
    for (const c of comments) {
      if (!byFile.has(c.file_path)) byFile.set(c.file_path, []);
      byFile.get(c.file_path).push(c);
    }
    body.innerHTML = [...byFile.entries()].map(([filePath, rows]) => {
      const rowsHtml = rows.map(c => {
        const ptsHtml = c.points != null
          ? `<span class="all-comments-pts ${c.points < 0 ? 'all-comments-pts-neg' : 'all-comments-pts-pos'}">${c.points > 0 ? '+' : ''}${c.points}</span>`
          : '';
        const postedHtml = c.posted
          ? `<span class="all-comments-posted" title="Posted to GitHub">&#10003;</span>`
          : `<span class="all-comments-unposted" title="Not yet posted">&#9679;</span>`;
        return `<div class="all-comments-row">
          <span class="all-comments-line">L${c.line_number}</span>
          ${postedHtml}
          <span class="all-comments-text">${escapeHtml(c.body)}</span>
          ${ptsHtml}
        </div>`;
      }).join('');
      return `<div class="all-comments-file">
        <div class="all-comments-file-name">${escapeHtml(filePath)}</div>
        ${rowsHtml}
      </div>`;
    }).join('');
  }

  renderRepoExplorer(tree, filePoints, onFileClick, onFilePointsSave) {
    this._onFileClick = onFileClick;
    this._onFilePointsSave = onFilePointsSave;
    this._content.innerHTML = `
      <div class="repo-explorer">
        <div class="left-panel">
          <button class="left-panel-toggle" title="Collapse panel">&#9664;</button>
          <div class="left-panel-inner">
            <div id="scores-summary"></div>
            <div class="file-tree-panel" id="file-tree-panel">
              <ul class="file-tree">${renderTree(tree, filePoints)}</ul>
            </div>
          </div>
        </div>
        <div class="file-sections-list" id="file-sections-list">
          <div class="no-file-msg">Select a file to view its contents</div>
        </div>
      </div>
    `;
    this._content.querySelector('.left-panel-toggle').addEventListener('click', e => {
      const panel = e.currentTarget.closest('.left-panel');
      const collapsed = panel.classList.toggle('collapsed');
      e.currentTarget.innerHTML = collapsed ? '&#9654;' : '&#9664;';
      e.currentTarget.title = collapsed ? 'Expand panel' : 'Collapse panel';
    });
    const treePanel = document.getElementById('file-tree-panel');
    treePanel.addEventListener('toggle', e => {
      if (!e.target.open) return;
      autoExpandDir(e.target);
    }, true);
    treePanel.addEventListener('click', e => {
      if (e.target.closest('.tree-pts-wrap')) return;
      const el = e.target.closest('.tree-file-name');
      if (!el) return;
      const path = el.dataset.path;
      if (!path) return;
      document.querySelectorAll('.tree-file-name.active').forEach(a => a.classList.remove('active'));
      el.classList.add('active');
      this._onFileClick?.(path);
    });
    treePanel.addEventListener('click', e => {
      const ecBtn = e.target.closest('.tree-ec-btn');
      if (ecBtn) {
        const path = ecBtn.dataset.path;
        const pts = parseInt(ecBtn.dataset.points, 10);
        const extraCredit = ecBtn.dataset.ec !== '1';
        this._onFilePointsSave?.(path, pts, extraCredit);
        this.updateTreeFilePoints(path, pts, extraCredit);
        return;
      }
      const btn = e.target.closest('.tree-pts-btn');
      if (!btn) return;
      const path = btn.dataset.path;
      const currentVal = btn.dataset.points ?? '';
      const currentEc = btn.closest('.tree-pts-wrap')?.dataset.ec === '1';
      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'tree-pts-input';
      input.dataset.path = path;
      input.value = currentVal;
      input.min = '0';
      btn.replaceWith(input);
      input.focus();
      input.select();
      const commit = () => {
        const val = input.value.trim();
        const pts = val === '' ? null : parseInt(val, 10);
        this._onFilePointsSave?.(path, pts);
        this.updateTreeFilePoints(path, pts, pts == null ? false : currentEc);
      };
      const cancel = () => {
        this.updateTreeFilePoints(path, currentVal === '' ? null : parseInt(currentVal, 10), currentEc);
      };
      input.addEventListener('blur', commit, { once: true });
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); input.removeEventListener('blur', commit); input.blur(); cancel(); }
      });
    });
  }

  updateTreeFilePoints(filePath, totalPoints, extraCredit = false) {
    const treePanel = document.getElementById('file-tree-panel');
    if (!treePanel) return;
    const existing = treePanel.querySelector(`.tree-pts-wrap[data-path="${CSS.escape(filePath)}"]`);
    if (!existing) return;
    const points = totalPoints == null ? null : { total_points: totalPoints, extra_credit: extraCredit };
    existing.outerHTML = renderPtsControls(filePath, points);
  }

  _getOrCreateFileSection(filePath) {
    const list = document.getElementById('file-sections-list');
    if (!list) return null;
    const existing = [...list.querySelectorAll('.file-section')].find(s => s.dataset.path === filePath);
    if (existing) {
      if (!existing.open) existing.open = true;
      existing.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return existing;
    }
    list.querySelector('.no-file-msg')?.remove();
    const section = document.createElement('details');
    section.className = 'file-section';
    section.dataset.path = filePath;
    section.open = true;
    const filename = filePath.split('/').pop();
    section.innerHTML = `
      <summary class="file-section-summary">
        <span class="file-section-path" title="${escapeHtml(filePath)}">${escapeHtml(filename)}</span>
        <button class="file-section-close" title="Close">&times;</button>
      </summary>
      <div class="file-section-body"></div>
      <div class="file-section-resizer"></div>
    `;
    section.querySelector('.file-section-close').addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const abort = this._sectionAborts.get(filePath);
      if (abort) { abort.abort(); this._sectionAborts.delete(filePath); }
      section.remove();
      if (!list.querySelector('.file-section')) {
        list.innerHTML = '<div class="no-file-msg">Select a file to view its contents</div>';
      }
    });
    list.appendChild(section);
    return section;
  }

  renderFileLoading(path) {
    const section = this._getOrCreateFileSection(path);
    if (!section) return;
    const body = section.querySelector('.file-section-body');
    if (body) body.innerHTML = '<div class="file-note">Loading...</div>';
  }

  renderFileContent(path, data, comments = [], suggestions = [], { onCommentSave, onCommentDelete, viewAllHref } = {}) {
    const section = this._getOrCreateFileSection(path);
    if (!section) return;
    const body = section.querySelector('.file-section-body');
    if (!body) return;

    if (data.tooBig) {
      body.innerHTML = '<div class="file-note">File too large to display</div>';
      return;
    }
    if (data.binary) {
      body.innerHTML = '<div class="file-note">Binary file - cannot display</div>';
      return;
    }

    const byLine = {};
    for (const c of comments) {
      (byLine[c.line_number] ??= []).push(c);
    }

    const lines = (data.content ?? '').split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

    const lang = getLanguage(path);
    let highlightedLines = null;
    if (lang && window.hljs) {
      try {
        const result = window.hljs.highlight(data.content ?? '', { language: lang });
        highlightedLines = splitHighlightedLines(result.value);
        if (highlightedLines.length > lines.length) highlightedLines.pop();
      } catch { /* fall back to plain text */ }
    }

    const linesHtml = lines.map((line, i) => {
      const lineNum = i + 1;
      const lineComments = byLine[lineNum] ?? [];
      const lineContent = highlightedLines ? (highlightedLines[i] ?? escapeHtml(line)) : escapeHtml(line);
      return `
        <div class="file-line" data-line="${lineNum}">
          <span class="line-num">${lineNum}</span>
          <button class="line-add-btn" data-line="${lineNum}" title="Add comment">+</button>
          <span class="line-text">${lineContent}</span>
        </div>
        ${lineComments.map(c => renderComment(c)).join('')}
        <div class="line-comment-form" data-line="${lineNum}" style="display:none">
          <textarea class="comment-textarea" placeholder="Comment..."></textarea>
          <div class="comment-suggestions"></div>
          <div class="comment-form-row">
            <input type="number" class="comment-points-input" placeholder="pts" step="1">
            <button class="comment-save-btn" data-line="${lineNum}">Save</button>
            <button class="comment-cancel-btn" data-line="${lineNum}">Cancel</button>
          </div>
        </div>
      `;
    }).join('');

    const viewAllLink = viewAllHref
      ? ` <a class="view-all-link" href="${viewAllHref}">View all students</a>`
      : '';
    const savedScroll = body.scrollTop;
    body.innerHTML = `
      <div class="file-content-path">${escapeHtml(path)}${viewAllLink}</div>
      <div class="file-lines">${linesHtml}</div>
    `;
    body.scrollTop = savedScroll;

    if (this._sectionAborts.has(path)) this._sectionAborts.get(path).abort();
    const abort = new AbortController();
    this._sectionAborts.set(path, abort);

    body.addEventListener('click', e => {
      const addBtn = e.target.closest('.line-add-btn');
      if (addBtn) {
        const lineNum = parseInt(addBtn.dataset.line, 10);
        const form = body.querySelector(`.line-comment-form[data-line="${lineNum}"]`);
        if (!form) return;
        const isVisible = form.style.display !== 'none';
        if (isVisible) {
          hideForm(form);
        } else {
          showForm(form, suggestions);
        }
        return;
      }

      const editBtn = e.target.closest('.comment-edit-btn');
      if (editBtn) {
        const commentEl = editBtn.closest('.line-comment');
        const id = parseInt(commentEl.dataset.id, 10);
        const lineNum = parseInt(commentEl.dataset.line, 10);
        const commentBody = commentEl.querySelector('.comment-body').dataset.body;
        const pts = commentEl.dataset.points !== '' ? parseInt(commentEl.dataset.points, 10) : null;
        const form = body.querySelector(`.line-comment-form[data-line="${lineNum}"]`);
        if (!form) return;
        showForm(form, suggestions, { id, body: commentBody, pts });
        return;
      }

      const saveBtn = e.target.closest('.comment-save-btn');
      if (saveBtn) {
        const lineNum = parseInt(saveBtn.dataset.line, 10);
        const form = body.querySelector(`.line-comment-form[data-line="${lineNum}"]`);
        if (!form) return;
        const text = form.querySelector('.comment-textarea').value.trim();
        if (!text) return;
        const ptsRaw = form.querySelector('.comment-points-input').value;
        const pts = ptsRaw !== '' ? parseInt(ptsRaw, 10) : null;
        const existingId = form.dataset.editId ? parseInt(form.dataset.editId, 10) : null;
        onCommentSave?.(lineNum, text, pts, existingId);
        return;
      }

      const cancelBtn = e.target.closest('.comment-cancel-btn');
      if (cancelBtn) {
        const lineNum = parseInt(cancelBtn.dataset.line, 10);
        const form = body.querySelector(`.line-comment-form[data-line="${lineNum}"]`);
        if (form) hideForm(form);
        return;
      }

      const deleteBtn = e.target.closest('.comment-delete-btn');
      if (deleteBtn) {
        const commentEl = deleteBtn.closest('.line-comment');
        const id = parseInt(commentEl.dataset.id, 10);
        onCommentDelete?.(id);
        return;
      }

    }, { signal: abort.signal });

    body.addEventListener('change', e => {
      const select = e.target.closest('.comment-suggestions-select');
      if (!select) return;
      const opt = select.options[select.selectedIndex];
      if (!opt || opt.value === '') return;
      const form = select.closest('.line-comment-form');
      if (!form) return;
      form.querySelector('.comment-textarea').value = opt.value;
      form.querySelector('.comment-points-input').value = opt.dataset.points ?? '';
      select.selectedIndex = 0;
      form.querySelector('.comment-textarea').focus();
    }, { signal: abort.signal });
  }

  renderFileError(path, msg) {
    const section = this._getOrCreateFileSection(path);
    if (!section) return;
    const body = section.querySelector('.file-section-body');
    if (body) body.innerHTML = `<p class="error-msg" style="padding:14px;margin:0">${escapeHtml(msg)}</p>`;
  }

  showFileError(filePath, msg) {
    const list = document.getElementById('file-sections-list');
    if (!list) return;
    const section = [...list.querySelectorAll('.file-section')].find(s => s.dataset.path === filePath);
    if (!section) return;
    const body = section.querySelector('.file-section-body');
    if (!body) return;
    const banner = document.createElement('p');
    banner.className = 'error-msg file-error-banner';
    banner.textContent = msg;
    body.insertBefore(banner, body.firstChild);
  }

}

function autoExpandDir(details) {
  const ul = details.querySelector(':scope > ul');
  if (!ul) return;
  if (ul.querySelector(':scope > li > .tree-file-name')) return;
  const firstSubDir = ul.querySelector(':scope > li > details.tree-dir');
  if (firstSubDir) firstSubDir.open = true;
}

// Directory roll-ups show what the files are graded out of, so extra credit is left out.
function sumDirPoints(node, filePoints) {
  if (node.type === 'file') {
    const points = filePoints?.get(node.path);
    return points && !points.extra_credit ? points.total_points : 0;
  }
  return (node.children ?? []).reduce((sum, child) => sum + sumDirPoints(child, filePoints), 0);
}

function hasDirPoints(node, filePoints) {
  if (node.type === 'file') return filePoints?.has(node.path) ?? false;
  return (node.children ?? []).some(child => hasDirPoints(child, filePoints));
}

function renderTree(nodes, filePoints) {
  return nodes.map(node => {
    if (node.type === 'dir') {
      const rollup = hasDirPoints(node, filePoints) ? sumDirPoints(node, filePoints) : null;
      const rollupHtml = rollup != null ? ` <span class="tree-dir-pts">${rollup}</span>` : '';
      return `<li><details class="tree-dir">
        <summary>${escapeHtml(node.name)}${rollupHtml}</summary>
        <ul>${renderTree(node.children ?? [], filePoints)}</ul>
      </details></li>`;
    }
    return `<li class="tree-file-item"><span class="tree-file-name" data-path="${escapeHtml(node.path)}">${escapeHtml(node.name)}</span>${renderPtsControls(node.path, filePoints?.get(node.path) ?? null)}</li>`;
  }).join('');
}

// Points button plus, once points are set, a toggle marking the file as extra credit.
function renderPtsControls(path, points) {
  const p = escapeHtml(path);
  if (points == null) {
    return `<span class="tree-pts-wrap" data-path="${p}" data-ec="0"><button class="tree-pts-btn tree-pts-empty" data-path="${p}" data-points="" title="Set total points">+</button></span>`;
  }
  const ec = points.extra_credit;
  const ecTitle = ec
    ? 'Extra credit: starts at 0 and adds to the total without raising the max. Click to make it a regular question.'
    : 'Click to mark as extra credit';
  return `<span class="tree-pts-wrap" data-path="${p}" data-ec="${ec ? 1 : 0}">`
    + `<button class="tree-ec-btn${ec ? ' tree-ec-on' : ''}" data-path="${p}" data-points="${points.total_points}" data-ec="${ec ? 1 : 0}" title="${ecTitle}">EC</button>`
    + `<button class="tree-pts-btn" data-path="${p}" data-points="${points.total_points}" title="Set total points">${points.total_points}</button>`
    + `</span>`;
}

function testSummaryClass(result) {
  if (result.run_error) return 'test-summary test-summary-error';
  const failed = (result.packages ?? []).flatMap(p => p.suites ?? [])
    .some(s => (s.failures ?? 0) + (s.errors ?? 0) > 0);
  return failed ? 'test-summary test-summary-failed' : 'test-summary test-summary-passed';
}

function testSummaryText(result) {
  if (result.run_error) return 'Error';
  const suites = (result.packages ?? []).flatMap(p => p.suites ?? []);
  const totalTests = suites.reduce((n, s) => n + (s.tests ?? 0), 0);
  const totalFail = suites.reduce((n, s) => n + (s.failures ?? 0) + (s.errors ?? 0), 0);
  if (totalFail === 0) return `✓ All passed (${totalTests})`;
  return `✗ ${totalFail} failed / ${totalTests}`;
}

function renderTestHierarchy(packages) {
  return packages.map(pkg => {
    const pkgFailed = pkg.suites.some(s => (s.failures ?? 0) + (s.errors ?? 0) > 0);
    return `<details class="test-pkg" ${pkgFailed ? 'open' : ''}>
      <summary class="test-pkg-name">${escapeHtml(pkg.name || '(default package)')}</summary>
      ${pkg.suites.map(suite => renderSuite(suite)).join('')}
    </details>`;
  }).join('');
}

function renderSuite(suite) {
  const failed = (suite.failures ?? 0) + (suite.errors ?? 0) > 0;
  const icon = failed ? '✗' : '✓';
  const cls = failed ? 'test-suite-failed' : 'test-suite-passed';
  return `<details class="test-suite" ${failed ? 'open' : ''}>
    <summary class="${cls}">${icon} ${escapeHtml(suite.name)} (${suite.tests - (suite.failures ?? 0) - (suite.errors ?? 0) - (suite.skipped ?? 0)}/${suite.tests})</summary>
    <ul class="test-case-list">
      ${(suite.cases ?? []).map(c => renderCase(c)).join('')}
    </ul>
  </details>`;
}

function renderCase(c) {
  if (c.status === 'passed') {
    return `<li class="tc-passed">✓ ${escapeHtml(c.name)}${c.time != null ? ` <span class="tc-time">${c.time.toFixed(2)}s</span>` : ''}</li>`;
  }
  if (c.status === 'skipped') {
    return `<li class="tc-skipped">- ${escapeHtml(c.name)}</li>`;
  }
  const msg = c.message ? ` <span class="tc-msg">${escapeHtml(c.message)}</span>` : '';
  return `<li class="tc-failed">✗ ${escapeHtml(c.name)}${msg}</li>`;
}

function getLanguage(filePath) {
  const ext = filePath?.split('.').pop()?.toLowerCase();
  const map = {
    java: 'java', js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', py: 'python', cpp: 'cpp', cc: 'cpp', cxx: 'cpp',
    c: 'c', h: 'c', hpp: 'cpp', cs: 'csharp', html: 'html', xml: 'xml',
    css: 'css', json: 'json', sh: 'bash', bash: 'bash', rb: 'ruby',
    go: 'go', rs: 'rust', kt: 'kotlin', sql: 'sql', yaml: 'yaml', yml: 'yaml',
  };
  return map[ext] ?? null;
}

function splitHighlightedLines(html) {
  const lines = [];
  let current = '';
  const openSpans = [];
  let i = 0;
  while (i < html.length) {
    if (html[i] === '<') {
      const end = html.indexOf('>', i);
      const tag = html.slice(i, end + 1);
      if (tag.startsWith('<span')) {
        const m = tag.match(/class="([^"]*)"/);
        openSpans.push(m ? m[1] : '');
        current += tag;
      } else if (tag === '</span>') {
        openSpans.pop();
        current += tag;
      } else {
        current += tag;
      }
      i = end + 1;
    } else if (html[i] === '\n') {
      for (let j = openSpans.length - 1; j >= 0; j--) current += '</span>';
      lines.push(current);
      current = openSpans.map(c => `<span class="${c}">`).join('');
      i++;
    } else if (html[i] === '&') {
      const semi = html.indexOf(';', i);
      current += html.slice(i, semi + 1);
      i = semi + 1;
    } else {
      current += html[i++];
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatTimestamp(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr.includes('T') ? isoStr : isoStr + 'Z');
  if (isNaN(d)) return isoStr;
  return d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}

function renderComment(c) {
  const pts = c.points != null ? c.points : '';
  const ptsLabel = c.points != null
    ? `<span class="comment-points ${c.points < 0 ? 'comment-points-neg' : 'comment-points-pos'}">${c.points > 0 ? '+' : ''}${c.points}</span>`
    : '';
  return `<div class="line-comment" data-id="${c.id}" data-line="${c.line_number}" data-points="${pts}">
    ${ptsLabel}
    <span class="comment-body" data-body="${escapeHtml(c.body)}">${escapeHtml(c.body)}</span>
    <span class="comment-actions">
      <button class="comment-edit-btn">Edit</button>
      <button class="comment-delete-btn">Delete</button>
    </span>
  </div>`;
}

function showForm(form, suggestions, { id, body, pts } = {}) {
  form.style.display = '';
  form.querySelector('.comment-textarea').value = body ?? '';
  form.querySelector('.comment-points-input').value = pts != null ? pts : '';
  form.dataset.editId = id ?? '';
  const suggestionsEl = form.querySelector('.comment-suggestions');
  if (suggestions.length > 0) {
    suggestionsEl.innerHTML = `<select class="comment-suggestions-select">
      <option value="">-- reuse comment --</option>
      ${suggestions.map(s => `<option value="${escapeHtml(s.body)}" data-points="${s.points ?? ''}">${escapeHtml(s.body.length > 60 ? s.body.slice(0, 60) + '…' : s.body)}</option>`).join('')}
    </select>`;
  } else {
    suggestionsEl.innerHTML = '';
  }
  form.querySelector('.comment-textarea').focus();
}

function hideForm(form) {
  form.style.display = 'none';
  form.querySelector('.comment-textarea').value = '';
  form.querySelector('.comment-points-input').value = '';
  delete form.dataset.editId;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
