export class View {
  constructor() {
    this._content = document.getElementById('content');
    this._userBadge = document.getElementById('user-badge');
  }

  showUser(user) {
    let html = escapeHtml(user.github_username ?? '');
    if (user.isAdmin) html += ' <span class="admin-badge">admin</span>';
    this._userBadge.innerHTML = html;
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

  renderClaimForm(courses, selectedCourseId, students) {
    const courseOptions = courses.map(c =>
      `<option value="${escapeHtml(String(c.id))}" ${String(c.id) === String(selectedCourseId) ? 'selected' : ''}>${escapeHtml(c.name ?? c.github_org)}</option>`
    ).join('');

    let nameSection;
    if (students.length === 0) {
      nameSection = '<p class="empty-msg">No unclaimed names in this course.</p>';
    } else {
      const studentOptions = students.map(s =>
        `<option value="${escapeHtml(s.canvas_user_id)}">${escapeHtml(s.name ?? s.canvas_user_id)}</option>`
      ).join('');
      nameSection = `
        <div class="field">
          <label for="student-select">Your name</label>
          <select id="student-select">
            <option value="">Select your name...</option>
            ${studentOptions}
          </select>
        </div>
        <button type="submit" id="claim-btn">Confirm</button>
        <p id="claim-error" class="error-msg hidden"></p>
      `;
    }

    this._content.innerHTML = `
      <form id="claim-form">
        <div class="field">
          <label for="course-select">Course</label>
          <select id="course-select">
            <option value="">Select a course...</option>
            ${courseOptions}
          </select>
        </div>
        ${nameSection}
      </form>
    `;
  }

  renderStudentHome({ name, course_name, github_org, assignments = [] }) {
    const label = course_name
      ? `${escapeHtml(course_name)} (${escapeHtml(github_org)})`
      : escapeHtml(github_org);

    const available = assignments.filter(a => a.status === 'PUBLISHED' && !a.accepted);
    const accepted = assignments.filter(a => a.accepted);

    const STATUS_COLORS = {
      PUBLISHED: 'background:#dcfce7;color:#166534',
      LOCKED: 'background:#fef9c3;color:#854d0e',
      SOLUTION: 'background:#f3e8ff;color:#6b21a8',
    };

    function assignmentRow(a, showAccept) {
      const label = escapeHtml(a.template_repo ?? 'Assignment');
      const color = STATUS_COLORS[a.status] ?? '';
      const badge = `<span class="status-badge" style="${color}">${escapeHtml(a.status)}</span>`;
      const links = (!showAccept && a.repo_url)
        ? `<a href="${escapeHtml(a.repo_url)}" target="_blank" rel="noopener">Repo</a> · <a href="${escapeHtml(a.pr_url)}" target="_blank" rel="noopener">PR</a>`
        : '';
      const btn = showAccept
        ? `<button class="accept-btn" data-assignment-id="${a.id}">Accept</button>`
        : '';
      return `<li class="assignment-item" data-assignment-id="${a.id}">${label} ${badge} ${links ? `${links} ` : ''}${btn}</li>`;
    }

    const availableHtml = available.length
      ? `<ul class="assignment-list">${available.map(a => assignmentRow(a, true)).join('')}</ul>`
      : '<p class="empty-msg">No new assignments.</p>';
    const acceptedHtml = accepted.length
      ? `<ul class="assignment-list">${accepted.map(a => assignmentRow(a, false)).join('')}</ul>`
      : '<p class="empty-msg">No accepted assignments yet.</p>';

    this._content.innerHTML = `
      <div class="claimed-box">
        <p>You are identified as <strong>${escapeHtml(name)}</strong> in ${label}.</p>
      </div>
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


  setSubmitLoading(loading) {
    const btn = this._content.querySelector('#claim-btn');
    if (btn) btn.disabled = loading;
  }

  showError(msg) {
    const el = this._content.querySelector('#claim-error');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  clearError() {
    const el = this._content.querySelector('#claim-error');
    if (el) {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  onCourseChange(handler) {
    this._content.addEventListener('change', e => {
      if (e.target.id === 'course-select') handler(e.target.value || null);
    });
  }

  onSubmit(handler) {
    this._content.addEventListener('submit', e => {
      if (e.target.id !== 'claim-form') return;
      e.preventDefault();
      const select = this._content.querySelector('#student-select');
      if (!select || !select.value) return;
      handler(select.value);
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
  set_description:   'Set description',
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
