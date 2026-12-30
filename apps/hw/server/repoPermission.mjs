// GitHub logins are case-insensitive.
function isSameGithubUser(a, b) {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

// GitHub's legacy permission name ('admin' | 'write' | 'read' | 'none') for
// each level hw grants.
export const GITHUB_PERMISSION = { push: 'write', pull: 'read', none: 'none' };

// The access a student should hold on their own repo for an assignment
// (joined with its course, for solution_github_user):
//   'push' - can push from anywhere
//   'pull' - read-only; changes go through the hw workspace, which pushes
//            with hw's own token
//   'none' - not a collaborator at all (a timed assignment they haven't
//            finished, so they can't read the questions before starting)
// attemptEnded says whether the student's timed attempt is over.
export function studentRepoPermission(assignment, githubUser, { attemptEnded = false } = {}) {
  if (isSameGithubUser(assignment.solution_github_user, githubUser)) return 'push';
  const open = assignment.status === 'PUBLISHED' || assignment.status === 'PREVIEW';
  if (!open) return 'pull';
  if (assignment.time_limit_minutes) return attemptEnded ? 'pull' : 'none';
  return assignment.workspace_only ? 'pull' : 'push';
}
