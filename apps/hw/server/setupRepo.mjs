export const STEPS = {
  CREATE_REPO:       'create_repo',
  WAIT_REPO_READY:   'wait_repo_ready',
  SET_DESCRIPTION:   'set_description',
  ADD_COLLABORATORS: 'add_collaborators',
  CREATE_BRANCH:     'create_branch',
  CREATE_PR:         'create_pr',
};

const QUESTIONS_BRANCH = 'questions';

export async function setupRepo(github, {
  org, templateOwner, templateRepo, repoPrefix,
  collaborators = [], studentName = null, githubUser, onStep = () => {},
}) {
  const repoName = `${repoPrefix}-${githubUser}`;
  let currentStep = null;

  try {
    // CREATE_REPO
    currentStep = STEPS.CREATE_REPO;
    try {
      await github.createRepoFromTemplate(templateOwner, templateRepo, org, repoName);
    } catch (err) {
      if (err.status !== 422) throw err;
      // 422 = repo already exists, continue
    }
    onStep(STEPS.CREATE_REPO);

    // WAIT_REPO_READY - always runs, produces defaultBranch + defaultBranchSha
    currentStep = STEPS.WAIT_REPO_READY;
    const { repoData, defaultBranch, defaultBranchSha } = await github.pollUntilReady(org, repoName);
    void repoData;
    onStep(STEPS.WAIT_REPO_READY);

    // SET_DESCRIPTION
    if (studentName) {
      currentStep = STEPS.SET_DESCRIPTION;
      await github.updateRepo(org, repoName, {
        description: `${templateRepo} - ${studentName}`,
      });
      onStep(STEPS.SET_DESCRIPTION);
    }

    // ADD_COLLABORATORS
    currentStep = STEPS.ADD_COLLABORATORS;
    await github.addCollaborator(org, repoName, githubUser, 'push');
    for (const collaborator of collaborators) {
      try {
        await github.addCollaborator(org, repoName, collaborator, 'push');
      } catch (err) {
        if (err.status !== 404 && err.status !== 422) throw err;
        // skip unknown or invalid collaborators
      }
    }
    onStep(STEPS.ADD_COLLABORATORS);

    // CREATE_BRANCH
    currentStep = STEPS.CREATE_BRANCH;
    let branchAlreadyExisted = false;
    try {
      await github.createRef(org, repoName, `refs/heads/${QUESTIONS_BRANCH}`, defaultBranchSha);
    } catch (err) {
      if (err.status !== 422) throw err;
      branchAlreadyExisted = true;
    }

    if (!branchAlreadyExisted) {
      // Create an empty commit on the default branch so the PR has a diff
      // (GitHub rejects PRs where head and base point to the same commit)
      const baseCommit = await github.getCommit(org, repoName, defaultBranchSha);
      const initCommit = await github.createCommit(org, repoName, {
        message: 'Initialize submission branch',
        tree: baseCommit.tree.sha,
        parents: [defaultBranchSha],
      });
      await github.updateRef(org, repoName, `heads/${defaultBranch}`, initCommit.sha);
    }
    onStep(STEPS.CREATE_BRANCH);

    // CREATE_PR
    currentStep = STEPS.CREATE_PR;
    let prUrl;
    const prBody = studentName
      ? `Student: ${studentName} (@${githubUser})\n\nSubmission PR for instructor and TA review.`
      : 'Submission PR for instructor and TA review.';
    try {
      const pr = await github.createPullRequest(org, repoName, {
        title: 'Feedback',
        head: defaultBranch,
        base: QUESTIONS_BRANCH,
        body: prBody,
      });
      prUrl = pr.html_url;
    } catch (err) {
      if (err.status !== 422) throw err;
      // PR already exists - fetch it
      const prs = await github.listPullRequests(org, repoName, { state: 'all', perPage: 1 });
      if (!prs.length) throw Object.assign(new Error('PR already exists but could not be fetched'), { status: 422 });
      prUrl = prs[0].html_url;
    }
    onStep(STEPS.CREATE_PR);

    return {
      repoUrl: `https://github.com/${org}/${repoName}`,
      prUrl,
    };
  } catch (err) {
    err.step = currentStep;
    throw err;
  }
}
