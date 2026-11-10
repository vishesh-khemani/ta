// Deterministic feedback for a student's test run: overall counts plus what
// changed since their previous run. Results use the shared test runner shape
// ({ packages: [{ name, suites: [{ name, cases: [{ name, status }] }] }] }).

function caseKey(pkg, suite, testCase) {
  return `${pkg.name}/${suite.name}/${testCase.name}`;
}

function caseStatuses(results) {
  const statuses = new Map();
  for (const pkg of results?.packages ?? []) {
    for (const suite of pkg.suites ?? []) {
      for (const testCase of suite.cases ?? []) {
        statuses.set(caseKey(pkg, suite, testCase), testCase.status);
      }
    }
  }
  return statuses;
}

export function summarize(results) {
  const statuses = [...caseStatuses(results).values()];
  return { passed: statuses.filter(s => s === 'passed').length, total: statuses.length };
}

export function testDelta(previous, current) {
  const before = caseStatuses(previous);
  const after = caseStatuses(current);
  const delta = {
    ...summarize(current),
    previousPassed: previous ? summarize(previous).passed : null,
    newlyPassing: [], newlyFailing: [], stillFailing: [], newTests: [],
  };
  for (const [key, status] of after) {
    const was = before.get(key);
    const passing = status === 'passed';
    if (was === undefined) {
      if (previous) delta.newTests.push(key);
      if (!passing && status !== 'skipped') delta.stillFailing.push(key);
    } else if (passing && was !== 'passed') {
      delta.newlyPassing.push(key);
    } else if (!passing && status !== 'skipped') {
      (was === 'passed' ? delta.newlyFailing : delta.stillFailing).push(key);
    }
  }
  return delta;
}
