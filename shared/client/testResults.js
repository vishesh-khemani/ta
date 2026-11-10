// Test-result rendering shared by grade (grader view) and hw (student
// workspace). Results use the shared test runner shape:
// { packages: [{ name, suites: [{ name, tests, failures, errors, skipped, cases }] }], run_error }.
// Test names and messages come from student code, so everything is escaped.

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function testSummaryClass(result) {
  if (result.run_error) return 'test-summary test-summary-error';
  const failed = (result.packages ?? []).flatMap(p => p.suites ?? [])
    .some(s => (s.failures ?? 0) + (s.errors ?? 0) > 0);
  return failed ? 'test-summary test-summary-failed' : 'test-summary test-summary-passed';
}

export function testSummaryText(result) {
  if (result.run_error) return 'Error';
  const suites = (result.packages ?? []).flatMap(p => p.suites ?? []);
  const totalTests = suites.reduce((n, s) => n + (s.tests ?? 0), 0);
  const totalFail = suites.reduce((n, s) => n + (s.failures ?? 0) + (s.errors ?? 0), 0);
  if (totalFail === 0) return `✓ All passed (${totalTests})`;
  return `✗ ${totalFail} failed / ${totalTests}`;
}

export function renderTestHierarchy(packages) {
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
