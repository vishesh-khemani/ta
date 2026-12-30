import { renderUserBadge } from '/user.js';

const STATUS_LABELS = {
  UNPUBLISHED: 'Unpublished',
  PREVIEW: 'Preview',
  PUBLISHED: 'Published',
  LOCKED: 'Locked',
  SOLUTION: 'Solution',
};

export class AssignmentDetailView {
  constructor() {
    this._content = document.getElementById('page-content');
    this._backLink = document.getElementById('back-link');
    this._userBadge = document.getElementById('user-badge');
    this._people = [];
    this._repoInfo = {};
  }

  showUser(user) {
    renderUserBadge(this._userBadge, user);
  }

  render({ assignment, course, people }) {
    this._people = people;
    this._assignmentId = assignment.id;
    this._repoInfo = {};
    this._timed = assignment.time_limit_minutes ? assignment : null;
    this._attempts = new Map();
    this._overrides = new Map();

    const courseId = course?.id ?? assignment.course_id;
    this._backLink.href = `/admin/courses/course/assignments/?id=${courseId}`;

    const title = assignment.template_repo ?? 'Assignment';
    document.title = `${title} - ${course?.github_org ?? ''}`;

    const statusLabel = STATUS_LABELS[assignment.status] ?? assignment.status;
    const statusClass = `status status-${assignment.status.toLowerCase()}`;
    const canLock = assignment.status === 'PUBLISHED';
    const canUnlock = assignment.status === 'LOCKED';
    const canOpenSolution = assignment.status === 'LOCKED';
    const canCloseSolution = assignment.status === 'SOLUTION';
    const solutionMisconfigured = (canOpenSolution || canCloseSolution) && (!course?.solution_github_user || !assignment.repo_prefix);
    const solutionConfigNote = solutionMisconfigured
      ? `<span class="solution-config-missing">Solution release requires <code>solution_github_user</code> on the course${!assignment.repo_prefix ? ' and <code>repo_prefix</code> on this assignment' : ''}.</span>`
      : '';

    this._content.innerHTML = `
      <h1>${escapeHtml(title)}</h1>
      <div class="assignment-meta">
        <span class="${escapeHtml(statusClass)}">${escapeHtml(statusLabel)}</span>
        ${canLock ? `<div class="lock-section"><button id="lock-assignment-btn">Lock assignment</button></div>` : ''}
        ${canUnlock ? `<div class="lock-section"><button id="unlock-assignment-btn">Publish (reinstate write access)</button></div>` : ''}
        ${canOpenSolution ? `<div class="solution-section">${solutionConfigNote}<button id="open-solution-btn"${solutionMisconfigured ? ' disabled' : ''}>Release solution</button></div>` : ''}
        ${canCloseSolution ? `<div class="solution-section">${solutionConfigNote}<button id="close-solution-btn"${solutionMisconfigured ? ' disabled' : ''}>Retract solution</button></div>` : ''}
        ${assignment.template_repo && course?.github_org ? `<a href="https://github.com/${escapeHtml(course.github_org)}/${escapeHtml(assignment.template_repo)}" target="_blank" class="template-repo-link">Template</a>` : ''}
        ${assignment.repo_prefix ? `<span class="repo-prefix">Prefix: <code>${escapeHtml(assignment.repo_prefix)}</code></span>` : ''}
        <span class="created-at">${formatDate(assignment.created_at)}</span>
      </div>
      ${this._renderSettings(assignment)}
      <div class="people-header">
        <h2>People</h2>
        ${people.length > 0 ? `<button id="refresh-repo-btn">Refresh repo info</button>` : ''}
        ${people.length > 0 ? `<button id="update-stale-repos-btn">Update stale repos</button>` : ''}
        ${people.length > 0 && assignment.status !== 'UNPUBLISHED' ? `<button id="resend-invites-btn" title="Re-invite students who can't access their repo and have no live invitation">Resend invites</button>` : ''}
      </div>
      ${people.length === 0
        ? '<p class="empty">No people enrolled in this course.</p>'
        : `<table>
            <thead>
              <tr>
                <th>Role</th>
                <th>GitHub</th>
                <th>Repo</th>
                <th>PR</th>
                <th>Access</th>
                <th>Commits</th>
                <th>Latest Commit</th>
                <th>Questions Stale</th>
                ${this._timed ? '<th>Attempt</th><th title="This student\'s own time limit, e.g. extra time. Empty uses the assignment\'s.">Time limit</th>' : ''}
              </tr>
            </thead>
            <tbody id="people-tbody">${this._renderPeopleRows()}</tbody>
          </table>`}
    `;
  }

  _renderSettings(a) {
    const timed = !!a.time_limit_minutes;
    return `
      <section class="settings-section" aria-labelledby="settings-heading">
        <h2 id="settings-heading">Academic integrity</h2>
        <label class="setting-row">
          <input type="checkbox" id="workspace-only-cb"${a.workspace_only || timed ? ' checked' : ''}${timed ? ' disabled' : ''}>
          <span><strong>Workspace only.</strong> Students get read-only repos on GitHub and change their code only in the hw workspace, which blocks pasting from outside it.</span>
        </label>
        <fieldset class="timing">
          <legend>Timed</legend>
          <label>Opens <input type="datetime-local" id="opens-at" value="${escapeHtml(toLocalInput(a.opens_at))}"></label>
          <label>Closes <input type="datetime-local" id="closes-at" value="${escapeHtml(toLocalInput(a.closes_at))}"></label>
          <label>Time limit <input type="number" id="time-limit" min="1" step="1" value="${a.time_limit_minutes ?? ''}"> minutes</label>
          <p class="hint">Leave all three empty for an untimed assignment. A student's time starts when they press <em>Start</em> in the workspace and ends after the time limit or at the close, whichever comes first; their saved work is then committed for them. Timed assignments are workspace only, and students can't open their repo on GitHub until their time is up.</p>
        </fieldset>
        <div class="settings-actions"><button id="save-settings-btn">Save settings</button><span id="settings-result" role="status"></span></div>
      </section>`;
  }

  onSaveSettings(fn) {
    document.getElementById('save-settings-btn')?.addEventListener('click', fn);
    const limit = document.getElementById('time-limit');
    const cb = document.getElementById('workspace-only-cb');
    limit?.addEventListener('input', () => {
      // A timed assignment is always workspace only.
      const timed = limit.value.trim() !== '';
      if (timed) cb.checked = true;
      cb.disabled = timed;
    });
  }

  // { workspace_only, opens_at, closes_at, time_limit_minutes }, or { error }.
  readSettings() {
    const opens = document.getElementById('opens-at').value;
    const closes = document.getElementById('closes-at').value;
    const limitText = document.getElementById('time-limit').value.trim();
    const limit = limitText === '' ? null : Number(limitText);
    if (limit !== null && !Number.isInteger(limit)) return { error: 'The time limit must be a whole number of minutes.' };
    return {
      workspace_only: document.getElementById('workspace-only-cb').checked,
      opens_at: opens ? new Date(opens).toISOString() : null,
      closes_at: closes ? new Date(closes).toISOString() : null,
      time_limit_minutes: limit,
    };
  }

  setSettingsLoading(loading) {
    const btn = document.getElementById('save-settings-btn');
    if (!btn) return;
    btn.disabled = loading;
    btn.textContent = loading ? 'Saving...' : 'Save settings';
  }

  showSettingsResult({ error, sync } = {}) {
    const el = document.getElementById('settings-result');
    if (!el) return;
    if (error) {
      el.className = 'result-failed';
      el.textContent = error;
      return;
    }
    let msg = 'Saved.';
    if (sync) {
      msg += sync.updated.length ? ` Repo access changed for ${sync.updated.length} student(s).` : ' No repo access needed changing.';
      if (sync.failed.length) msg += ` ${sync.failed.length} failed: ${sync.failed.map(f => `${f.github_user}: ${f.error}`).join('; ')}`;
    }
    el.className = sync?.failed.length ? 'result-failed' : '';
    el.textContent = msg;
  }

  onLockAssignment(fn) {
    const btn = document.getElementById('lock-assignment-btn');
    if (btn) btn.addEventListener('click', fn);
  }

  setLockLoading(loading) {
    const btn = document.getElementById('lock-assignment-btn');
    if (!btn) return;
    btn.disabled = loading;
    btn.textContent = loading ? 'Locking...' : 'Lock assignment';
  }

  showLockResult({ locked, succeeded, failed }) {
    const section = document.querySelector('.lock-section');
    if (!section) return;
    section.querySelector('.lock-result')?.remove();

    let msg;
    if (locked) {
      msg = `Assignment locked. ${succeeded.length} repo(s) set to read-only.`;
    } else {
      msg = `Lock failed: ${succeeded.length} repo(s) set to read-only, ${failed.length} failed.`;
    }
    if (failed.length) {
      const details = failed.map(f => `${escapeHtml(f.github_user)}: ${escapeHtml(f.error)}`).join('; ');
      msg += ` Failures: ${details}`;
    }

    const cls = locked ? 'lock-result' : 'lock-result result-failed';
    const btn = document.getElementById('lock-assignment-btn');
    if (btn) {
      btn.insertAdjacentHTML('afterend', `<span class="${cls}">${msg}</span>`);
    }
  }

  onUnlockAssignment(fn) {
    const btn = document.getElementById('unlock-assignment-btn');
    if (btn) btn.addEventListener('click', fn);
  }

  setUnlockLoading(loading) {
    const btn = document.getElementById('unlock-assignment-btn');
    if (!btn) return;
    btn.disabled = loading;
    btn.textContent = loading ? 'Unlocking...' : 'Publish (reinstate write access)';
  }

  showUnlockResult({ unlocked, succeeded, failed }) {
    const section = document.querySelector('.lock-section');
    if (!section) return;
    section.querySelector('.lock-result')?.remove();

    let msg;
    if (unlocked) {
      msg = `Published. ${succeeded.length} repo(s) restored to write access.`;
    } else {
      msg = `Publish failed: ${succeeded.length} repo(s) restored, ${failed.length} failed.`;
    }
    if (failed.length) {
      const details = failed.map(f => `${escapeHtml(f.github_user)}: ${escapeHtml(f.error)}`).join('; ');
      msg += ` Failures: ${details}`;
    }

    const cls = unlocked ? 'lock-result' : 'lock-result result-failed';
    const btn = document.getElementById('unlock-assignment-btn');
    if (btn) {
      btn.insertAdjacentHTML('afterend', `<span class="${cls}">${msg}</span>`);
    }
  }

  onOpenSolution(fn) {
    const btn = document.getElementById('open-solution-btn');
    if (btn) btn.addEventListener('click', fn);
  }

  setOpenSolutionLoading(loading) {
    const btn = document.getElementById('open-solution-btn');
    if (!btn) return;
    btn.disabled = loading;
    btn.textContent = loading ? 'Releasing...' : 'Release solution';
  }

  showOpenSolutionResult({ opened, succeeded, failed }) {
    const section = document.querySelector('.solution-section');
    if (!section) return;
    section.querySelector('.solution-result')?.remove();

    let msg;
    if (opened) {
      msg = `Solution released. ${succeeded.length} student(s) granted read access.`;
    } else if (failed.length === 1 && !failed[0].github_user) {
      msg = `Release failed: ${escapeHtml(failed[0].error)}`;
    } else {
      msg = `Release failed: ${succeeded.length} succeeded, ${failed.length} failed.`;
    }
    if (failed.length && failed.some(f => f.github_user)) {
      const details = failed.filter(f => f.github_user).map(f => `${escapeHtml(f.github_user)}: ${escapeHtml(f.error)}`).join('; ');
      msg += ` Failures: ${details}`;
    }

    const cls = opened ? 'solution-result' : 'solution-result result-failed';
    const btn = document.getElementById('open-solution-btn');
    if (btn) {
      btn.insertAdjacentHTML('afterend', `<span class="${cls}">${msg}</span>`);
    }
  }

  onCloseSolution(fn) {
    const btn = document.getElementById('close-solution-btn');
    if (btn) btn.addEventListener('click', fn);
  }

  setCloseSolutionLoading(loading) {
    const btn = document.getElementById('close-solution-btn');
    if (!btn) return;
    btn.disabled = loading;
    btn.textContent = loading ? 'Retracting...' : 'Retract solution';
  }

  showCloseSolutionResult({ closed, succeeded, failed }) {
    const section = document.querySelector('.solution-section');
    if (!section) return;
    section.querySelector('.solution-result')?.remove();

    let msg;
    if (closed) {
      msg = `Solution retracted. ${succeeded.length} student(s) removed.`;
    } else if (failed.length === 1 && !failed[0].github_user) {
      msg = `Retract failed: ${escapeHtml(failed[0].error)}`;
    } else {
      msg = `Retract failed: ${succeeded.length} succeeded, ${failed.length} failed.`;
    }
    if (failed.length && failed.some(f => f.github_user)) {
      const details = failed.filter(f => f.github_user).map(f => `${escapeHtml(f.github_user)}: ${escapeHtml(f.error)}`).join('; ');
      msg += ` Failures: ${details}`;
    }

    const cls = closed ? 'solution-result' : 'solution-result result-failed';
    const btn = document.getElementById('close-solution-btn');
    if (btn) {
      btn.insertAdjacentHTML('afterend', `<span class="${cls}">${msg}</span>`);
    }
  }

  onRefreshRepoInfo(fn) {
    const btn = document.getElementById('refresh-repo-btn');
    if (btn) btn.addEventListener('click', fn);
  }

  setRepoInfoLoading(loading) {
    const btn = document.getElementById('refresh-repo-btn');
    if (!btn) return;
    btn.disabled = loading;
    btn.textContent = loading ? 'Refreshing...' : 'Refresh repo info';
  }

  onUpdateStaleRepos(fn) {
    const btn = document.getElementById('update-stale-repos-btn');
    if (btn) btn.addEventListener('click', fn);
  }

  setUpdateStaleReposLoading(loading) {
    const btn = document.getElementById('update-stale-repos-btn');
    if (!btn) return;
    btn.disabled = loading;
    btn.textContent = loading ? 'Updating...' : 'Update stale repos';
  }

  showUpdateStaleReposResult({ pushed, autoMerged, failed }) {
    const btn = document.getElementById('update-stale-repos-btn');
    if (!btn) return;
    btn.parentElement.querySelector('.update-stale-repos-result')?.remove();
    const prCount = pushed - autoMerged;
    let msg = pushed === 0
      ? 'All repos already up to date.'
      : `Updated ${pushed} repo(s): ${autoMerged} auto-merged${prCount > 0 ? `, ${prCount} PR(s) opened` : ''}.`;
    if (failed.length) {
      const reasons = [...new Set(failed.map(f => f.error))];
      msg += ` ${failed.length} failed: ${reasons.join('; ')}`;
    }
    const cls = failed.length ? 'update-stale-repos-result result-failed' : 'update-stale-repos-result';
    btn.insertAdjacentHTML('afterend', `<span class="${cls}">${escapeHtml(msg)}</span>`);
  }

  onResendInvites(fn) {
    const btn = document.getElementById('resend-invites-btn');
    if (btn) btn.addEventListener('click', fn);
  }

  setResendInvitesLoading(loading) {
    const btn = document.getElementById('resend-invites-btn');
    if (!btn) return;
    btn.disabled = loading;
    btn.textContent = loading ? 'Resending...' : 'Resend invites';
  }

  showResendInvitesResult({ resent, failed }) {
    const btn = document.getElementById('resend-invites-btn');
    if (!btn) return;
    btn.parentElement.querySelector('.resend-invites-result')?.remove();
    let msg = resent.length === 0
      ? 'No invites needed resending.'
      : `Resent ${resent.length} invite(s): ${resent.map(r => r.github_user).join(', ')}.`;
    if (failed.length) {
      msg += ` ${failed.length} failed: ${failed.map(f => f.github_user ? `${f.github_user}: ${f.error}` : f.error).join('; ')}`;
    }
    const cls = failed.length ? 'resend-invites-result result-failed' : 'resend-invites-result';
    btn.insertAdjacentHTML('afterend', `<span class="${cls}">${escapeHtml(msg)}</span>`);
  }

  updateRepoInfo(repoInfo, { cached = false, fetchedAt = null } = {}) {
    this._repoInfo = Object.fromEntries(repoInfo.map(r => [r.github_user, r]));
    const tbody = document.getElementById('people-tbody');
    if (tbody) tbody.innerHTML = this._renderPeopleRows();
    const btn = document.getElementById('refresh-repo-btn');
    if (btn) {
      const existing = btn.parentElement.querySelector('.repo-info-fetched-at');
      if (existing) existing.remove();
      if (fetchedAt) {
        const label = cached ? 'cached' : 'fetched';
        const time = new Date(fetchedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        btn.insertAdjacentHTML('afterend', `<span class="repo-info-fetched-at">${label} at ${time}</span>`);
      }
    }
  }

  showRepoInfoError(msg) {
    const btn = document.getElementById('refresh-repo-btn');
    if (!btn) return;
    btn.parentElement.querySelector('.repo-info-fetched-at')?.remove();
    btn.parentElement.querySelector('.repo-info-fetch-error')?.remove();
    btn.insertAdjacentHTML('afterend', `<span class="repo-info-fetch-error">${escapeHtml(msg)}</span>`);
  }

  get timed() {
    return !!this._timed;
  }

  // A timed assignment's attempts and time overrides (lists from the API).
  setAttempts({ attempts, overrides }) {
    const key = u => u.toLowerCase();
    this._attempts = new Map(attempts.map(a => [key(a.github_user), a]));
    this._overrides = new Map(overrides.map(o => [key(o.github_user), o]));
    const tbody = document.getElementById('people-tbody');
    if (tbody) tbody.innerHTML = this._renderPeopleRows();
  }

  // fn(githubUser, minutes | null) when an admin sets or clears a student's time limit.
  onTimeOverride(fn) {
    const tbody = document.getElementById('people-tbody');
    if (!tbody || !this._timed) return;
    const base = this._timed.time_limit_minutes;
    tbody.addEventListener('click', e => {
      const btn = e.target.closest('button[data-override]');
      if (!btn) return;
      const factor = btn.dataset.override;
      fn(btn.dataset.user, factor === 'clear' ? null : Math.round(base * Number(factor)));
    });
    tbody.addEventListener('change', e => {
      const input = e.target.closest('input.override-input');
      if (!input) return;
      const text = input.value.trim();
      const minutes = text === '' ? null : Number(text);
      if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1)) {
        input.setCustomValidity('A whole number of minutes');
        input.reportValidity();
        return;
      }
      input.setCustomValidity('');
      fn(input.dataset.user, minutes);
    });
  }

  showOverrideError(githubUser, msg) {
    const cell = document.querySelector(`.override-cell[data-user="${CSS.escape(githubUser)}"] .override-error`);
    if (cell) cell.textContent = msg;
  }

  _timedCells(p) {
    if (!p.github_user) return '<td></td><td></td>';
    const key = p.github_user.toLowerCase();
    const a = this._attempts.get(key);
    const o = this._overrides.get(key);
    const time = iso => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    let attempt = '<span class="none">Not started</span>';
    if (a?.submitted_at) attempt = `<span class="access-ok" title="Started ${escapeHtml(time(a.started_at))}">Submitted ${escapeHtml(time(a.submitted_at))}</span>`;
    else if (a?.submit_error) attempt = `<span class="access-bad" title="${escapeHtml(a.submit_error)}">Submit failed (${a.submit_tries}×)</span>`;
    else if (a && Date.parse(a.ends_at) <= Date.now()) attempt = '<span class="access-warn">Submitting…</span>';
    else if (a) attempt = `<span class="access-warn">In progress, until ${escapeHtml(time(a.ends_at))}</span>`;
    const user = escapeHtml(p.github_user);
    return `<td>${attempt}</td>
      <td class="override-cell" data-user="${user}">
        <input type="number" min="1" step="1" class="override-input" data-user="${user}" value="${o?.time_limit_minutes ?? ''}" placeholder="${this._timed.time_limit_minutes}" aria-label="Time limit for ${user} in minutes">
        <button data-override="1.5" data-user="${user}" title="1.5 × ${this._timed.time_limit_minutes} minutes">1.5×</button>
        <button data-override="2" data-user="${user}" title="2 × ${this._timed.time_limit_minutes} minutes">2×</button>
        ${o ? `<button data-override="clear" data-user="${user}" title="Use the assignment's time limit">Clear</button>` : ''}
        <span class="override-error"></span>
      </td>`;
  }

  showError(msg) {
    this._content.innerHTML = `<p style="color:#c00">${escapeHtml(msg)}</p>`;
  }

  _renderPeopleRows() {
    if (!this._people.length) {
      return '<tr><td colspan="8" class="none">No people enrolled.</td></tr>';
    }
    return this._people.map(p => {
      const info = p.github_user ? (this._repoInfo[p.github_user] ?? null) : null;

      let commitCount = '<span class="none">-</span>';
      let latestCommit = '<span class="none">-</span>';
      let questionsStale = '<span class="none">-</span>';
      const access = info ? formatAccess(info) : '<span class="none">-</span>';

      if (info) {
        commitCount = info.commit_count != null
          ? escapeHtml(String(info.commit_count))
          : '<span class="none">-</span>';
        latestCommit = info.latest_commit_at
          ? escapeHtml(formatDate(info.latest_commit_at))
          : '<span class="none">-</span>';
        if (info.questions_modified === true) {
          questionsStale = '<span class="stale-modified" title="Student committed to the questions branch; template updates will skip this repo">Student commits</span>';
        } else if (info.questions_stale === true) {
          questionsStale = '<span class="stale-yes">Stale</span>';
        } else if (info.questions_stale === false) {
          questionsStale = '<span class="stale-no">Up to date</span>';
        }
        if (info.errors?.length) {
          const title = escapeHtml(info.errors.join('; '));
          commitCount = `<span class="repo-info-error" title="${title}">err</span>`;
          latestCommit = '';
          questionsStale = '';
        }
      }

      return `
        <tr>
          <td>${escapeHtml(formatRole(p.role))}</td>
          <td>${p.github_user ? escapeHtml(p.github_user) : '<span class="none">-</span>'}</td>
          <td>${p.repo_url ? `<a href="${escapeHtml(p.repo_url)}" target="_blank">Repo</a> · <a class="workspace-link" href="/workspace/?assignment=${this._assignmentId}&user=${encodeURIComponent(p.github_user)}" target="_blank">Workspace</a>` : '<span class="none">-</span>'}</td>
          <td>${p.pr_url ? `<a href="${escapeHtml(p.pr_url)}" target="_blank">PR</a>` : '<span class="none">-</span>'}</td>
          <td>${access}</td>
          <td>${commitCount}</td>
          <td>${latestCommit}</td>
          <td>${questionsStale}</td>
          ${this._timed ? this._timedCells(p) : ''}
        </tr>`;
    }).join('');
  }
}

function formatAccess({ access, invite }) {
  if (access === 'write') return '<span class="access-ok">Write</span>';
  if (access === 'read') {
    return invite === 'pending' ? '<span class="access-ok">Read</span> <span class="access-warn">(invite pending)</span>' : '<span class="access-ok">Read</span>';
  }
  if (invite === 'pending') return '<span class="access-warn" title="Student hasn\'t accepted the GitHub invitation yet">Invite pending</span>';
  if (invite === 'expired') return '<span class="access-bad" title="GitHub invitations expire after 7 days">Invite expired</span>';
  if (access === 'none') return '<span class="access-bad" title="No access and no invitation (declined, or never invited)">No access</span>';
  return '<span class="none">-</span>';
}

// An ISO time as a datetime-local input value, in the browser's time zone.
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatRole(role) {
  if (!role) return '-';
  return role.replace('Enrollment', '');
}

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
