// GitHub logins are case-insensitive.
function isSameGithubUser(a, b) {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

// GitHub's legacy permission name ('admin' | 'write' | 'read' | 'none') for
// each level hw grants.
export const GITHUB_PERMISSION = { push: 'write', pull: 'read' };

// The access a student should hold on their own repo for an assignment
// (joined with its course, for solution_github_user):
//   'push' - can push from anywhere
//   'pull' - read-only; changes go through the hw workspace, which pushes
//            with hw's own token
export function studentRepoPermission(assignment, githubUser) {
  if (isSameGithubUser(assignment.solution_github_user, githubUser)) return 'push';
  const open = assignment.status === 'PUBLISHED' || assignment.status === 'PREVIEW';
  if (!open) return 'pull';
  return assignment.workspace_only ? 'pull' : 'push';
}
