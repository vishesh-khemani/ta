import { renderUserBadge } from '/user.js';

export class View {
  constructor() {
    this._content = document.getElementById('content');
    this._userBadge = document.getElementById('user-badge');
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  renderLoading() {
    this._content.innerHTML = '<p>Loading...</p>';
  }

  renderError(msg) {
    this._content.innerHTML = `<p class="error-msg">${escapeHtml(msg)}</p>`;
  }

  renderCourseForm(courses) {
    if (courses.length === 0) {
      this._content.innerHTML = '<p class="empty-msg">No courses available.</p>';
      return;
    }
    const options = courses.map(c =>
      `<option value="${escapeHtml(String(c.id))}">${escapeHtml(c.name ?? c.github_org)}</option>`
    ).join('');
    this._content.innerHTML = `
      <div class="field">
        <label for="course-select">Course</label>
        <select id="course-select">
          <option value="">Select a course...</option>
          ${options}
        </select>
      </div>
    `;
  }

  renderStudentHome({ course, assignments = [], orgInvite = null }) {
    const label = course?.name
      ? `${escapeHtml(course.name)} (${escapeHtml(course.github_org)})`
      : escapeHtml(course?.github_org ?? '');

    const available = assignments.filter(a => (a.status === 'PUBLISHED' || a.status === 'PREVIEW') && !a.accepted);
    const accepted = assignments.filter(a => a.accepted);

    const STATUS_COLORS = {
      PREVIEW: 'background:#e0f2fe;color:#075985',
      PUBLISHED: 'background:#dcfce7;color:#166534',
      LOCKED: 'background:#fef9c3;color:#854d0e',
      SOLUTION: 'background:#f3e8ff;color:#6b21a8',
    };

    function inviteNotice(invite) {
      if (!invite) return '';
      if (invite.expired) {
        return `<div class="invite-notice invite-expired">Your GitHub invitation to this repo expired. The workspace still works; to push from your own computer, ask your instructor to resend it.</div>`;
      }
      return `<div class="invite-notice">The workspace works now. To push from your own computer or see the repo on GitHub, <a href="${escapeHtml(invite.url)}" target="_blank" rel="noopener">accept the GitHub invitation</a>.</div>`;
    }

    // Workspace-only and timed assignments are done in the workspace, so a
    // GitHub invitation (for read access) isn't worth nagging about.
    function modeNote(a) {
      if (a.time_limit_minutes) {
        const at = iso => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        return `<div class="mode-note"><strong>Timed:</strong> ${a.time_limit_minutes} minutes, between ${escapeHtml(at(a.opens_at))} and ${escapeHtml(at(a.closes_at))}. Open the workspace and press Start when you're ready; your repo on GitHub opens once your time is up. Pasting code from outside the workspace is turned off.</div>`;
      }
      if (a.workspace_only) return '<div class="mode-note">Work on this assignment in the workspace. Pushing from your own computer is turned off, and so is pasting code from outside the workspace.</div>';
      return '';
    }

    function assignmentRow(a, showAccept) {
      const label = escapeHtml(a.template_repo ?? 'Assignment');
      const color = STATUS_COLORS[a.status] ?? '';
      const badge = `<span class="status-badge" style="${color}">${escapeHtml(a.status)}</span>`;
      const links = (!showAccept && a.repo_url)
        ? `<a class="workspace-link" href="/workspace/?assignment=${a.id}">Open workspace</a> · <a href="${escapeHtml(a.repo_url)}" target="_blank" rel="noopener">Repo</a> · <a href="${escapeHtml(a.pr_url)}" target="_blank" rel="noopener">PR</a>`
        : '';
      const btn = showAccept
        ? `<button class="accept-btn" data-assignment-id="${a.id}">Accept</button>`
        : '';
      return `<li class="assignment-item" data-assignment-id="${a.id}">${label} ${badge} ${links ? `${links} ` : ''}${btn}${modeNote(a)}${a.workspace_only || a.time_limit_minutes ? '' : inviteNotice(a.invite)}</li>`;
    }

    const availableHtml = available.length
      ? `<ul class="assignment-list">${available.map(a => assignmentRow(a, true)).join('')}</ul>`
      : '<p class="empty-msg">No new assignments.</p>';
    const acceptedHtml = accepted.length
      ? `<ul class="assignment-list">${accepted.map(a => assignmentRow(a, false)).join('')}</ul>`
      : '<p class="empty-msg">No accepted assignments yet.</p>';

    this._content.innerHTML = `
      <div class="claimed-box">
        <p>Assignments for ${label}.</p>
      </div>
      ${course?.canvas_course_id ? `<p class="grades-link"><a href="/grades/?course=${encodeURIComponent(course.id)}">Your grades</a></p>` : ''}
      ${orgInvite ? `<div class="invite-notice org-invite-notice"><a href="${escapeHtml(orgInvite.url)}" target="_blank" rel="noopener">Accept your invitation to the ${escapeHtml(orgInvite.org)} GitHub organization</a> once, and you won't need to accept an invitation for each homework.</div>` : ''}
      <h2>Available</h2>
      ${availableHtml}
      <h2>Accepted</h2>
      ${acceptedHtml}
    `;
  }

  showAcceptLoading(assignmentId) {
    const item = this._content.querySelector(`.assignment-item[data-assignment-id="${assignmentId}"]`);
    if (!item) return;
    const btn = item.querySelector('.accept-btn');
    if (btn) btn.disabled = true;
    const progress = document.createElement('div');
    progress.className = 'step-progress';
    progress.innerHTML = renderStepList([], null, true);
    item.appendChild(progress);
  }

  showAcceptResult(assignmentId, { completedSteps, failedStep, error }) {
    const item = this._content.querySelector(`.assignment-item[data-assignment-id="${assignmentId}"]`);
    if (!item) return;
    let progress = item.querySelector('.step-progress');
    if (!progress) {
      progress = document.createElement('div');
      progress.className = 'step-progress';
      item.appendChild(progress);
    }
    progress.innerHTML = renderStepList(completedSteps, failedStep, false);
    if (error) {
      progress.innerHTML += `<p class="step-error">${escapeHtml(error)}</p>`;
      const btn = item.querySelector('.accept-btn');
      if (btn) btn.disabled = false;
    }
  }

  onAccept(handler) {
    this._content.addEventListener('click', e => {
      const btn = e.target.closest('.accept-btn');
      if (!btn) return;
      handler(Number(btn.dataset.assignmentId));
    });
  }

  onCourseChange(handler) {
    this._content.addEventListener('change', e => {
      if (e.target.id === 'course-select') handler(e.target.value || null);
    });
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const STEP_LABELS = {
  create_repo:       'Create repo',
  wait_repo_ready:   'Initialize repo',
  add_collaborators: 'Add collaborators',
  create_branch:     'Create branch',
  create_pr:         'Create pull request',
};
const ALL_STEPS = Object.keys(STEP_LABELS);

function renderStepList(completedSteps, failedStep, loading) {
  const done = new Set(completedSteps);
  const failedIdx = failedStep ? ALL_STEPS.indexOf(failedStep) : -1;
  const items = ALL_STEPS.map((step, i) => {
    let cls, icon;
    if (loading) {
      cls = 'step-pending'; icon = '○';
    } else if (done.has(step)) {
      cls = 'step-done'; icon = '✓';
    } else if (step === failedStep) {
      cls = 'step-failed'; icon = '✗';
    } else if (failedIdx !== -1 && i > failedIdx) {
      cls = 'step-not-reached'; icon = '○';
    } else {
      cls = 'step-skipped'; icon = '–';
    }
    return `<li class="step ${cls}">${icon} ${STEP_LABELS[step]}</li>`;
  }).join('');
  return `<ul class="step-list">${items}</ul>`;
}
