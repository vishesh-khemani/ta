import { renderUserBadge } from '/user.js';

export class CommentsView {
  constructor() {
    this._content = document.getElementById('content');
    this._userBadge = document.getElementById('user-badge');
    this._pageTitle = document.getElementById('page-title');
    this._backLink = document.getElementById('back-link');
    this._onSelectComment = null;
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  setTitle(assignment, course) {
    const title = assignment.repo_prefix ?? String(assignment.id);
    const courseName = course.name ?? course.github_org;
    document.title = `Comments - ${title} - ${courseName}`;
    this._pageTitle.textContent = `Comments: ${title}`;
    if (this._backLink) this._backLink.textContent = `← ${title}`;
  }

  setBackLink(courseId, assignmentId) {
    if (this._backLink) this._backLink.href = `/assignment/?courseId=${courseId}&id=${assignmentId}`;
  }

  renderLoading() {
    this._content.innerHTML = '<p>Loading...</p>';
  }

  renderError(msg) {
    this._content.innerHTML = `<p class="error-msg">${escapeHtml(msg)}</p>`;
  }

  onSelectComment(fn) {
    this._onSelectComment = fn;
  }

  renderComments(comments, courseId, assignmentId) {
    if (!comments.length) {
      this._content.innerHTML = '<p style="color:#9ca3af;font-size:0.9rem">No comments yet.</p>';
      return;
    }

    const select = document.createElement('select');
    select.className = 'comment-select';
    select.size = 1;

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = `-- select a comment (${comments.length}) --`;
    select.appendChild(placeholder);

    for (const c of comments) {
      const opt = document.createElement('option');
      opt.value = String(c.id);
      const pts = c.points != null ? ` [${c.points > 0 ? '+' : ''}${c.points}]` : '';
      const preview = c.body.length > 60 ? c.body.slice(0, 60) + '…' : c.body;
      opt.textContent = `${c.count}x | ${c.file_path}${pts} | ${preview}`;
      select.appendChild(opt);
    }

    this._content.innerHTML = '';
    this._content.appendChild(select);

    const detail = document.createElement('div');
    detail.className = 'detail';
    detail.id = 'comment-detail';
    this._content.appendChild(detail);

    select.addEventListener('change', () => {
      const id = parseInt(select.value, 10);
      const comment = comments.find(c => c.id === id) ?? null;
      this._renderDetail(detail, comment, courseId, assignmentId);
      if (this._onSelectComment) this._onSelectComment(comment);
    });

    // Restore selection from URL hash
    const hash = window.location.hash.slice(1);
    if (hash) {
      const id = parseInt(hash, 10);
      const match = comments.find(c => c.id === id);
      if (match) {
        select.value = String(id);
        this._renderDetail(detail, match, courseId, assignmentId);
      }
    }
  }

  _renderDetail(container, comment, courseId, assignmentId) {
    if (!comment) {
      container.innerHTML = '';
      return;
    }

    const pts = comment.points != null
      ? `<span class="detail-pts">${comment.points > 0 ? '+' : ''}${comment.points} pts</span>`
      : '';

    const fileParams = new URLSearchParams({ courseId, assignmentId, path: comment.file_path });
    if (comment.repos.length) fileParams.set('repos', comment.repos.join(','));
    const fileUrl = `/file/?${fileParams}`;
    const repoItems = comment.repos.map(repo => {
      const studentUrl = `/student/?${new URLSearchParams({ courseId, assignmentId, repo })}`;
      return `<li class="repo-item"><a class="repo-link" href="${escapeHtml(studentUrl)}">${escapeHtml(repo)}</a></li>`;
    }).join('');

    container.innerHTML = `
      <div class="detail-header">
        <span class="detail-count">${comment.count}x</span>
        <span class="detail-file">${escapeHtml(comment.file_path)}</span>
        ${pts}
        <a class="view-all-link" href="${escapeHtml(fileUrl)}">view file &rarr;</a>
      </div>
      <div class="detail-body">${escapeHtml(comment.body)}</div>
      <ul class="repo-list">${repoItems}</ul>
    `;

    history.replaceState(null, '', `#${comment.id}`);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
