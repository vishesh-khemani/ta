export function makeGithubClient({ token }) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  function apiError(status, message) {
    const err = new Error(message);
    err.status = status;
    return err;
  }

  // Like apiError, but appends GitHub's own error message from the response body.
  async function responseError(res, message) {
    const body = await res.json().catch(() => null);
    return apiError(res.status, body?.message ? `${message}: ${body.message}` : message);
  }

  async function listOrgRepos(org, { templatesOnly = false } = {}) {
    const repos = [];
    let url = `https://api.github.com/orgs/${org}/repos?per_page=100`;
    while (url) {
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`GitHub API ${res.status} for org repos ${org}`);
      const page = await res.json();
      repos.push(...page);
      const link = res.headers.get('link') ?? '';
      url = link.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
    }
    return templatesOnly ? repos.filter(r => r.is_template) : repos;
  }

  async function createOrgRepo(org, { name, private: isPrivate = true }) {
    const res = await fetch(`https://api.github.com/orgs/${org}/repos`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, private: isPrivate }),
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status} creating repo ${name} in ${org}`);
    return res.json();
  }

  async function createRepoFromTemplate(templateOwner, templateRepo, org, name) {
    const res = await fetch(`https://api.github.com/repos/${templateOwner}/${templateRepo}/generate`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner: org, name, private: true }),
    });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} creating repo ${name} from template ${templateOwner}/${templateRepo}`);
    return res.json();
  }

  async function getRepo(owner, repo) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting repo ${owner}/${repo}`);
    return res.json();
  }

  async function getUser(login) {
    const res = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting user ${login}`);
    return res.json();
  }

  async function getRef(owner, repo, ref) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/ref/${ref}`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting ref ${ref} in ${owner}/${repo}`);
    return res.json();
  }

  async function updateRepo(owner, repo, updates) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} updating repo ${owner}/${repo}`);
    return res.json();
  }

  async function addCollaborator(owner, repo, username, permission) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/collaborators/${username}`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ permission }),
    });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} adding collaborator ${username} to ${owner}/${repo}`);
  }

  // Effective permission: 'admin' | 'write' | 'read' | 'none'. A pending
  // invitation doesn't count, so an invitee who hasn't accepted reads as 'none'.
  async function getCollaboratorPermission(owner, repo, username) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/collaborators/${username}/permission`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting ${username}'s permission on ${owner}/${repo}`);
    return (await res.json()).permission;
  }

  async function removeCollaborator(owner, repo, username) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/collaborators/${username}`, {
      method: 'DELETE',
      headers,
    });
    if (!res.ok && res.status !== 404) throw apiError(res.status, `GitHub API ${res.status} removing collaborator ${username} from ${owner}/${repo}`);
  }

  async function listRepoInvitations(owner, repo) {
    const invitations = [];
    let url = `https://api.github.com/repos/${owner}/${repo}/invitations?per_page=100`;
    while (url) {
      const res = await fetch(url, { headers });
      if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} listing invitations for ${owner}/${repo}`);
      const page = await res.json();
      invitations.push(...page);
      const link = res.headers.get('link') ?? '';
      url = link.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
    }
    return invitations;
  }

  async function deleteRepoInvitation(owner, repo, invitationId) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/invitations/${invitationId}`, {
      method: 'DELETE',
      headers,
    });
    if (!res.ok && res.status !== 404) throw apiError(res.status, `GitHub API ${res.status} deleting invitation ${invitationId} for ${owner}/${repo}`);
  }

  async function getOrg(org) {
    const res = await fetch(`https://api.github.com/orgs/${org}`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting org ${org}`);
    return res.json();
  }

  // { state: 'active' | 'pending', role }, or null when the user is neither a
  // member nor invited.
  async function getOrgMembership(org, username) {
    const res = await fetch(`https://api.github.com/orgs/${org}/memberships/${encodeURIComponent(username)}`, { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting ${username}'s membership in ${org}`);
    return res.json();
  }

  // Invites a non-member to the org as a plain member. Only call this for
  // someone who isn't already a member: on a member it sets their role, which
  // would demote an owner.
  async function inviteToOrg(org, username) {
    const res = await fetch(`https://api.github.com/orgs/${org}/memberships/${encodeURIComponent(username)}`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'member' }),
    });
    if (!res.ok) throw await responseError(res, `GitHub API ${res.status} inviting ${username} to ${org}`);
    return res.json();
  }

  async function createRef(owner, repo, ref, sha) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/refs`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref, sha }),
    });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} creating ref ${ref} in ${owner}/${repo}`);
    return res.json();
  }

  async function getCommit(owner, repo, sha) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/commits/${sha}`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting commit ${sha} in ${owner}/${repo}`);
    return res.json();
  }

  async function createCommit(owner, repo, { message, tree, parents }) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, tree, parents }),
    });
    if (!res.ok) throw await responseError(res, `GitHub API ${res.status} creating commit in ${owner}/${repo}`);
    return res.json();
  }

  async function updateRef(owner, repo, ref, sha) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/refs/${ref}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha }),
    });
    if (!res.ok) throw await responseError(res, `GitHub API ${res.status} updating ref ${ref} in ${owner}/${repo}`);
    return res.json();
  }

  async function createPullRequest(owner, repo, { title, head, base, body }) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, head, base, body }),
    });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} creating PR in ${owner}/${repo}`);
    return res.json();
  }

  async function listPullRequests(owner, repo, { state = 'open', perPage = 30 } = {}) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls?state=${state}&per_page=${perPage}`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} listing PRs in ${owner}/${repo}`);
    return res.json();
  }

  // Every page of a list endpoint. Bodies come back as GitHub-sanitized HTML
  // (body_html) so review markdown can be shown without a markdown renderer.
  async function listAllHtml(url, what) {
    const items = [];
    for (let page = 1; page <= 10; page++) {
      const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}per_page=100&page=${page}`, {
        headers: { ...headers, Accept: 'application/vnd.github.html+json' },
      });
      if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} listing ${what}`);
      const batch = await res.json();
      items.push(...batch);
      if (batch.length < 100) break;
    }
    return items;
  }

  function listPullReviews(owner, repo, number) {
    return listAllHtml(`https://api.github.com/repos/${owner}/${repo}/pulls/${number}/reviews`, `reviews on ${owner}/${repo}#${number}`);
  }

  function listPullReviewComments(owner, repo, number) {
    return listAllHtml(`https://api.github.com/repos/${owner}/${repo}/pulls/${number}/comments`, `review comments on ${owner}/${repo}#${number}`);
  }

  async function listCommits(owner, repo, { author = null, perPage = 100 } = {}) {
    const params = new URLSearchParams({ per_page: String(perPage) });
    if (author) params.set('author', author);
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/commits?${params}`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} listing commits in ${owner}/${repo}`);
    return res.json();
  }

  async function getTree(owner, repo, treeSha, { recursive = false } = {}) {
    const url = `https://api.github.com/repos/${owner}/${repo}/git/trees/${treeSha}${recursive ? '?recursive=1' : ''}`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting tree ${treeSha} in ${owner}/${repo}`);
    return res.json();
  }

  async function getBlob(owner, repo, fileSha) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/blobs/${fileSha}`, { headers });
    if (!res.ok) throw apiError(res.status, `GitHub API ${res.status} getting blob ${fileSha} in ${owner}/${repo}`);
    return res.json();
  }

  async function createBlob(owner, repo, { content, encoding }) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/blobs`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, encoding }),
    });
    if (!res.ok) throw await responseError(res, `GitHub API ${res.status} creating blob in ${owner}/${repo}`);
    return res.json();
  }

  async function createTree(owner, repo, { tree }) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tree }),
    });
    if (!res.ok) throw await responseError(res, `GitHub API ${res.status} creating tree in ${owner}/${repo}`);
    return res.json();
  }

  async function mergeRepo(owner, repo, { base, head, commitMessage }) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/merges`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ base, head, commit_message: commitMessage }),
    });
    if (res.status === 204) return { status: 204 };
    if (!res.ok) throw await responseError(res, `GitHub API ${res.status} merging ${head} into ${base} in ${owner}/${repo}`);
    return res.json();
  }

  async function pollUntilReady(owner, repo, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const repoData = await getRepo(owner, repo);
        const defaultBranch = repoData.default_branch;
        const refData = await getRef(owner, repo, `heads/${defaultBranch}`);
        return { repoData, defaultBranch, defaultBranchSha: refData.object.sha };
      } catch {
        await new Promise(r => setTimeout(r, 2000));
      }
    }
    throw new Error(`Timed out waiting for repo ${owner}/${repo} to be ready`);
  }

  return { listOrgRepos, createOrgRepo, createRepoFromTemplate, getRepo, getUser, getRef, updateRepo, addCollaborator, getCollaboratorPermission, removeCollaborator, listRepoInvitations, deleteRepoInvitation, getOrg, getOrgMembership, inviteToOrg, createRef, getCommit, createCommit, updateRef, createPullRequest, listPullRequests, listPullReviews, listPullReviewComments, pollUntilReady, listCommits, getTree, getBlob, createBlob, createTree, mergeRepo };
}
