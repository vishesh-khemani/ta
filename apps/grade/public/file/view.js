import { renderUserBadge } from '/user.js';
import { fileScore } from '/scoring.js';
import { starterDiff, markHtml, summaryHtml } from '/diffMarks.js';

export class FileView {
  constructor() {
    this._content = document.getElementById('content');
    this._userBadge = document.getElementById('user-badge');
    this._backLink = document.getElementById('back-link');
    this._filePathEl = document.getElementById('file-path');
    this._suggestions = new Map(); // repo -> suggestions[]
    this._callbacks = new Map();   // repo -> { onCommentSave, onCommentDelete }
    this._listenerAbort = null;
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  setHeader(courseId, assignmentId, courseName, assignmentName, filePath, backUrl) {
    document.title = `${filePath} - Grade`;
    if (this._filePathEl) this._filePathEl.textContent = filePath;
    if (this._backLink) {
      this._backLink.href = backUrl ?? `/assignment/?courseId=${courseId}&id=${assignmentId}`;
      this._backLink.textContent = `← ${courseName} / ${assignmentName}`;
    }
  }

  renderLoading() {
    this._content.innerHTML = '<p>Loading...</p>';
  }

  renderError(msg) {
    this._content.innerHTML = `<p class="error-msg">${escapeHtml(msg)}</p>`;
  }

  renderEmpty() {
    this._content.innerHTML = '<p class="no-repos">No cloned repos found.</p>';
  }

  renderFileView(filePath, repoData, prefix, callbacks, { page, pageSize, total, pinnedRepos, filePoints, onPageChange, onPageSizeChange, onPin } = {}) {
    this._filePath = filePath;
    this._callbacks.clear();
    this._suggestions.clear();
    this._onPin = onPin ?? null;
    for (const [repo, cb] of Object.entries(callbacks)) {
      this._callbacks.set(repo, cb);
    }
    for (const { repo, suggestions } of repoData) {
      this._suggestions.set(repo, suggestions ?? []);
    }

    const sectionsHtml = repoData.map(({ repo, data, comments, testResult }) => {
      const studentName = stripPrefix(repo, prefix);
      const pinned = pinnedRepos?.has(repo) ?? false;
      return `
        <details class="student-section${pinned ? ' pinned' : ''}" data-repo="${escapeHtml(repo)}" open>
          <summary class="student-summary">
            <span class="student-name">${escapeHtml(studentName)}</span>
            <span class="student-repo-label">${escapeHtml(repo)}</span>
            ${renderPointsBadge(comments, filePoints)}
            ${renderTestBadge(testResult)}
            ${renderDiffSummary(data)}
            <button class="pin-btn${pinned ? ' pinned' : ''}" title="${pinned ? 'Unpin' : 'Pin'} student">${pinned ? 'Pinned' : 'Pin'}</button>
            <button class="tests-toggle-btn" title="Toggle test panel">Tests &#9656;</button>
          </summary>
          <div class="student-section-body">
            <div class="student-file-content">
              ${renderFileLines(data, comments, filePath)}
            </div>
            <div class="section-divider"></div>
            <div class="student-test-panel">
              ${renderTestPanel(testResult)}
            </div>
            <div class="section-resizer"></div>
          </div>
        </details>
      `;
    }).join('');

    this._content.innerHTML = `
      <div id="pagination-bar">${paginationHtml(page, pageSize, total)}</div>
      <div id="file-view-list">${sectionsHtml}</div>
    `;
    this._wirePagination(page, pageSize, total, onPageChange, onPageSizeChange);
    this._wireClickHandler();
    this._wireResizer();
  }

  _wirePagination(page, pageSize, total, onPageChange, onPageSizeChange) {
    document.getElementById('prev-page-btn')
      ?.addEventListener('click', () => onPageChange(page - 1));
    document.getElementById('next-page-btn')
      ?.addEventListener('click', () => onPageChange(page + 1));
    document.getElementById('page-size-select')
      ?.addEventListener('change', e => onPageSizeChange(parseInt(e.target.value, 10)));
  }

  updateRepoSection(repo, data, comments, suggestions, { filePoints, ...callbacks } = {}) {
    this._callbacks.set(repo, callbacks);
    this._suggestions.set(repo, suggestions ?? []);
    const section = this._content.querySelector(`.student-section[data-repo="${CSS.escape(repo)}"]`);
    if (!section) return;
    const contentEl = section.querySelector('.student-file-content');
    if (contentEl) contentEl.innerHTML = renderFileLines(data, comments, this._filePath ?? '');
    section.querySelector('.diff-summary')?.replaceWith(...htmlNodes(renderDiffSummary(data)));
    const badgeEl = section.querySelector('.student-points-badge');
    if (badgeEl) updatePointsBadge(badgeEl, comments, filePoints);
  }


  _wireResizer() {
    this._content.addEventListener('mousedown', e => {
      const isCorner = !!e.target.closest('.section-resizer');
      const isDivider = !!e.target.closest('.section-divider');
      if (!isCorner && !isDivider) return;
      e.preventDefault();

      const root = document.documentElement;
      const style = getComputedStyle(root);
      const startX = e.clientX;
      const startY = e.clientY;
      let onMove;

      if (isCorner) {
        const startH = parseFloat(style.getPropertyValue('--panel-h')) || 320;
        const firstSection = this._content.querySelector('.student-section');
        const startSectionW = firstSection ? firstSection.getBoundingClientRect().width : 700;
        onMove = ev => {
          root.style.setProperty('--panel-h', `${Math.max(80, startH + (ev.clientY - startY))}px`);
          root.style.setProperty('--section-w', `${Math.max(300, startSectionW + (ev.clientX - startX))}px`);
        };
      } else {
        const startW = parseFloat(style.getPropertyValue('--test-panel-w')) || 230;
        onMove = ev => {
          // drag right = smaller test panel (file area grows)
          root.style.setProperty('--test-panel-w', `${Math.max(80, Math.min(700, startW - (ev.clientX - startX)))}px`);
        };
      }

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  _wireClickHandler() {
    if (this._listenerAbort) this._listenerAbort.abort();
    this._listenerAbort = new AbortController();
    const sig = { signal: this._listenerAbort.signal };
    this._content.addEventListener('click', e => this._handleClick(e), sig);
    this._content.addEventListener('change', e => {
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
    }, sig);
    this._content.addEventListener('click', e => {
      const summary = e.target.closest('.test-hierarchy summary');
      if (!summary) return;
      const details = summary.parentElement;
      const testPanel = details.closest('.student-test-panel');
      if (!testPanel) return;
      const hierarchy = testPanel.querySelector('.test-hierarchy');
      const allDetails = [...hierarchy.querySelectorAll('details')];
      const idx = allDetails.indexOf(details);
      if (idx === -1) return;
      const willBeOpen = !details.open;
      for (const other of this._content.querySelectorAll('.student-test-panel')) {
        if (other === testPanel) continue;
        const otherDetails = other.querySelectorAll('.test-hierarchy details');
        if (otherDetails[idx] != null) otherDetails[idx].open = willBeOpen;
      }
    }, sig);
    this._content.addEventListener('dblclick', e => {
      const lineEl = e.target.closest('.file-line');
      if (!lineEl) return;
      const clickedText = lineEl.querySelector('.line-text')?.textContent ?? '';
      for (const panel of this._content.querySelectorAll('.student-file-content')) {
        let target = null;
        for (const line of panel.querySelectorAll('.file-line')) {
          if (line.querySelector('.line-text')?.textContent === clickedText) { target = line; break; }
        }
        if (!target) continue;
        const panelRect = panel.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        panel.scrollTop += (targetRect.top - panelRect.top) - panel.clientHeight / 2 + target.clientHeight / 2;
        target.classList.add('line-highlight');
        setTimeout(() => target.classList.remove('line-highlight'), 800);
      }
    }, sig);
  }

  _handleClick(e) {
    const pinBtn = e.target.closest('.pin-btn');
    if (pinBtn) {
      e.stopPropagation();
      const repo = pinBtn.closest('.student-section')?.dataset.repo;
      if (repo) this._onPin?.(repo);
      return;
    }

    const toggleBtn = e.target.closest('.tests-toggle-btn');
    if (toggleBtn) {
      e.stopPropagation();
      const bodies = this._content.querySelectorAll('.student-section-body');
      const nowHidden = !bodies[0]?.classList.contains('tests-hidden');
      const newLabel = nowHidden ? 'Tests &#9654;' : 'Tests &#9656;';
      for (const body of bodies) body.classList.toggle('tests-hidden', nowHidden);
      for (const btn of this._content.querySelectorAll('.tests-toggle-btn')) btn.innerHTML = newLabel;
      return;
    }

    const section = e.target.closest('.student-section');
    if (!section) return;
    const repo = section.dataset.repo;
    const suggestions = this._suggestions.get(repo) ?? [];
    const callbacks = this._callbacks.get(repo) ?? {};
    const panel = section.querySelector('.student-file-content');
    if (!panel) return;

    const addBtn = e.target.closest('.line-add-btn');
    if (addBtn) {
      const lineNum = parseInt(addBtn.dataset.line, 10);
      const form = panel.querySelector(`.line-comment-form[data-line="${lineNum}"]`);
      if (!form) return;
      if (form.style.display !== 'none') hideForm(form);
      else showForm(form, suggestions);
      return;
    }

    const editBtn = e.target.closest('.comment-edit-btn');
    if (editBtn) {
      const commentEl = editBtn.closest('.line-comment');
      const id = parseInt(commentEl.dataset.id, 10);
      const lineNum = parseInt(commentEl.dataset.line, 10);
      const body = commentEl.querySelector('.comment-body').dataset.body;
      const pts = commentEl.dataset.points !== '' ? parseInt(commentEl.dataset.points, 10) : null;
      const form = panel.querySelector(`.line-comment-form[data-line="${lineNum}"]`);
      if (!form) return;
      showForm(form, suggestions, { id, body, pts });
      return;
    }

    const saveBtn = e.target.closest('.comment-save-btn');
    if (saveBtn) {
      const lineNum = parseInt(saveBtn.dataset.line, 10);
      const form = panel.querySelector(`.line-comment-form[data-line="${lineNum}"]`);
      if (!form) return;
      const body = form.querySelector('.comment-textarea').value.trim();
      if (!body) return;
      const ptsRaw = form.querySelector('.comment-points-input').value;
      const pts = ptsRaw !== '' ? parseInt(ptsRaw, 10) : null;
      const existingId = form.dataset.editId ? parseInt(form.dataset.editId, 10) : null;
      callbacks.onCommentSave?.(lineNum, body, pts, existingId);
      return;
    }

    const cancelBtn = e.target.closest('.comment-cancel-btn');
    if (cancelBtn) {
      const lineNum = parseInt(cancelBtn.dataset.line, 10);
      const form = panel.querySelector(`.line-comment-form[data-line="${lineNum}"]`);
      if (form) hideForm(form);
      return;
    }

    const deleteBtn = e.target.closest('.comment-delete-btn');
    if (deleteBtn) {
      const commentEl = deleteBtn.closest('.line-comment');
      const id = parseInt(commentEl.dataset.id, 10);
      callbacks.onCommentDelete?.(id);
      return;
    }

  }
}

function paginationHtml(page, pageSize, total) {
  const start = page * pageSize + 1;
  const end = Math.min((page + 1) * pageSize, total);
  const totalPages = Math.ceil(total / pageSize);
  const sizes = [5, 10, 20];
  return `
    <button id="prev-page-btn" class="page-btn" ${page === 0 ? 'disabled' : ''}>&#8592; Prev</button>
    <span class="page-info">Showing ${start}&#8211;${end} of ${total}</span>
    <button id="next-page-btn" class="page-btn" ${page >= totalPages - 1 ? 'disabled' : ''}>Next &#8594;</button>
    <label class="page-size-label">Show
      <select id="page-size-select">
        ${sizes.map(s => `<option value="${s}"${s === pageSize ? ' selected' : ''}>${s}</option>`).join('')}
      </select>
    </label>
  `;
}

// filePoints: the file's configured { total_points, extra_credit }, or null.
function computePointsBadge(comments, filePoints) {
  const withPoints = (comments ?? []).filter(c => c.points != null);
  if (withPoints.length === 0 && filePoints == null) return null;
  const delta = withPoints.reduce((sum, c) => sum + c.points, 0);
  if (filePoints != null) {
    const { total_points: max, extra_credit } = filePoints;
    const score = fileScore(filePoints, delta);
    if (extra_credit) {
      return { text: `${score} / ${max} EC`, cls: score > 0 ? 'points-badge-ec' : 'points-badge-zero' };
    }
    const cls = score < max ? 'points-badge-neg' : score > max ? 'points-badge-pos' : 'points-badge-zero';
    return { text: `${score} / ${max}`, cls };
  }
  const sign = delta > 0 ? '+' : '';
  const cls = delta < 0 ? 'points-badge-neg' : delta > 0 ? 'points-badge-pos' : 'points-badge-zero';
  return { text: `${sign}${delta}`, cls };
}

function renderPointsBadge(comments, filePoints) {
  const result = computePointsBadge(comments, filePoints);
  if (!result) return `<span class="student-points-badge"></span>`;
  return `<span class="student-points-badge ${result.cls}">${result.text}</span>`;
}

function updatePointsBadge(el, comments, filePoints) {
  const result = computePointsBadge(comments, filePoints);
  if (!result) { el.className = 'student-points-badge'; el.textContent = ''; return; }
  el.className = `student-points-badge ${result.cls}`;
  el.textContent = result.text;
}

function renderDiffSummary(data) {
  return summaryHtml(starterDiff(data, shownLines(data).length));
}

function htmlNodes(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content.childNodes;
}

// The file's lines as shown: without the empty line after a final newline.
function shownLines(data) {
  const lines = (data?.content ?? '').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function renderTestBadge(result) {
  if (!result) return '';
  if (result.run_error) return '<span class="test-badge test-badge-error">Error</span>';
  const suites = (result.packages ?? []).flatMap(p => p.suites ?? []);
  const total = suites.reduce((n, s) => n + (s.tests ?? 0), 0);
  const failed = suites.reduce((n, s) => n + (s.failures ?? 0) + (s.errors ?? 0), 0);
  if (failed === 0) return `<span class="test-badge test-badge-passed">&#10003; ${total}</span>`;
  return `<span class="test-badge test-badge-failed">&#10007; ${failed}/${total}</span>`;
}

function renderTestPanel(result) {
  if (!result) return '<span class="test-none">No test results</span>';
  if (result.run_error) {
    return `<div class="test-summary test-summary-error">Error</div>
      <pre class="test-run-error-msg">${escapeHtml(result.run_error)}</pre>`;
  }
  const suites = (result.packages ?? []).flatMap(p => p.suites ?? []);
  const total = suites.reduce((n, s) => n + (s.tests ?? 0), 0);
  const failed = suites.reduce((n, s) => n + (s.failures ?? 0) + (s.errors ?? 0), 0);
  const summaryClass = failed === 0 ? 'test-summary test-summary-passed' : 'test-summary test-summary-failed';
  const summaryText = failed === 0 ? `&#10003; All passed (${total})` : `&#10007; ${failed} failed / ${total}`;
  const ranAt = result.ran_at ? `<span class="test-ran-at">${escapeHtml(formatTimestamp(result.ran_at))}</span>` : '';
  const hierarchy = (result.packages ?? []).length > 0
    ? `<div class="test-hierarchy">${renderTestHierarchy(result.packages)}</div>` : '';
  return `<div class="${summaryClass}">${summaryText}</div>${ranAt}${hierarchy}`;
}

function renderTestHierarchy(packages) {
  return packages.map(pkg => {
    const pkgFailed = pkg.suites.some(s => (s.failures ?? 0) + (s.errors ?? 0) > 0);
    return `<details class="test-pkg" ${pkgFailed ? 'open' : ''}>
      <summary>${escapeHtml(pkg.name || '(default package)')}</summary>
      ${pkg.suites.map(suite => renderSuite(suite)).join('')}
    </details>`;
  }).join('');
}

function renderSuite(suite) {
  const failed = (suite.failures ?? 0) + (suite.errors ?? 0) > 0;
  const icon = failed ? '&#10007;' : '&#10003;';
  const cls = failed ? 'test-suite-failed' : 'test-suite-passed';
  const passed = suite.tests - (suite.failures ?? 0) - (suite.errors ?? 0) - (suite.skipped ?? 0);
  return `<details class="test-suite" ${failed ? 'open' : ''}>
    <summary class="${cls}">${icon} ${escapeHtml(suite.name)} (${passed}/${suite.tests})</summary>
    <ul class="test-case-list">
      ${(suite.cases ?? []).map(c => renderCase(c)).join('')}
    </ul>
  </details>`;
}

function renderCase(c) {
  if (c.status === 'passed') {
    return `<li class="tc-passed">&#10003; ${escapeHtml(c.name)}</li>`;
  }
  if (c.status === 'skipped') {
    return `<li class="tc-skipped">- ${escapeHtml(c.name)}</li>`;
  }
  const msg = c.message ? ` <span class="tc-msg">${escapeHtml(c.message)}</span>` : '';
  return `<li class="tc-failed">&#10007; ${escapeHtml(c.name)}${msg}</li>`;
}

function formatTimestamp(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr.includes('T') ? isoStr : isoStr + 'Z');
  if (isNaN(d)) return isoStr;
  return d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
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

function renderFileLines(data, comments = [], filePath = '') {
  if (data.error) {
    return `<div class="file-error">${escapeHtml(data.error)}</div>`;
  }
  if (data.tooBig) {
    return `<div class="file-note">File too large to display</div>`;
  }
  if (data.binary) {
    return `<div class="file-note">Binary file - cannot display</div>`;
  }

  const byLine = {};
  for (const c of comments) {
    (byLine[c.line_number] ??= []).push(c);
  }

  const lines = shownLines(data);
  const diff = starterDiff(data, lines.length);

  const lang = filePath ? getLanguage(filePath) : null;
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
    const { gutter, lineClass } = markHtml(diff?.byLine.get(lineNum));
    return `
      <div class="file-line${lineClass}" data-line="${lineNum}">
        <span class="line-num">${lineNum}</span>
        ${gutter}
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

  return `<div class="file-lines">${linesHtml}</div>`;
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

function stripPrefix(repo, prefix) {
  const stripped = prefix && repo.startsWith(prefix) ? repo.slice(prefix.length) : repo;
  return stripped.replace(/^-+/, '');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
