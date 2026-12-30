import { AssignmentDetailModel } from './model.js';
import { AssignmentDetailView } from './view.js';

class AssignmentDetailController {
  constructor() {
    this._model = new AssignmentDetailModel();
    this._view = new AssignmentDetailView();
    this._assignmentId = null;
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    if (!id) {
      window.location.href = '/admin/courses/';
      return;
    }
    const action = params.get('action');

    const user = await this._model.getMe();
    if (!user.isAdmin) {
      window.location.href = '/';
      return;
    }
    this._view.showUser(user);

    try {
      const data = await this._model.getAssignment(id);
      this._assignmentId = id;
      this._view.render(data);
      this._bindViewHandlers();
      if (action === 'lock' && data.assignment.status === 'PUBLISHED') {
        this._lockAssignment({ skipConfirm: true });
      } else if (action === 'unlock' && data.assignment.status === 'LOCKED') {
        this._unlockAssignment({ skipConfirm: true });
      } else if (action === 'open-solution' && data.assignment.status === 'LOCKED') {
        this._openSolution({ skipConfirm: true });
      } else if (action === 'close-solution' && data.assignment.status === 'SOLUTION') {
        this._closeSolution({ skipConfirm: true });
      } else {
        this._refreshRepoInfo({ force: false });
      }
    } catch (err) {
      this._view.showError(err.message);
    }
  }

  _bindViewHandlers() {
    this._view.onSaveSettings(() => this._saveSettings());
    this._view.onTimeOverride((user, minutes) => this._setTimeOverride(user, minutes));
    this._loadAttempts();
    this._view.onRefreshRepoInfo(() => this._refreshRepoInfo({ force: true }));
    this._view.onUpdateStaleRepos(() => this._updateStaleRepos());
    this._view.onResendInvites(() => this._resendInvites());
    this._view.onLockAssignment(() => this._lockAssignment());
    this._view.onUnlockAssignment(() => this._unlockAssignment());
    this._view.onOpenSolution(() => this._openSolution());
    this._view.onCloseSolution(() => this._closeSolution());
  }

  async _loadAttempts() {
    if (!this._view.timed) return;
    try {
      this._view.setAttempts(await this._model.getAttempts(this._assignmentId));
    } catch { /* the columns stay empty */ }
  }

  async _setTimeOverride(user, minutes) {
    try {
      await this._model.setTimeOverride(this._assignmentId, user, minutes);
      await this._loadAttempts();
    } catch (err) {
      this._view.showOverrideError(user, err.message);
    }
  }

  async _saveSettings() {
    const settings = this._view.readSettings();
    if (settings.error) return this._view.showSettingsResult(settings);
    this._view.setSettingsLoading(true);
    try {
      const result = await this._model.saveSettings(this._assignmentId, settings);
      const data = await this._model.getAssignment(this._assignmentId);
      this._view.render(data);
      this._bindViewHandlers();
      this._view.showSettingsResult(result);
      this._refreshRepoInfo({ force: true });
    } catch (err) {
      this._view.showSettingsResult({ error: err.message });
    } finally {
      this._view.setSettingsLoading(false);
    }
  }

  async _lockAssignment({ skipConfirm = false } = {}) {
    if (!skipConfirm && !confirm('Set all student repos to read-only and lock this assignment?')) return;
    this._view.setLockLoading(true);
    try {
      const result = await this._model.lockAssignment(this._assignmentId);
      this._view.showLockResult(result);
      if (result.locked) {
        const data = await this._model.getAssignment(this._assignmentId);
        this._view.render(data);
        this._bindViewHandlers();
      }
    } catch (err) {
      this._view.showLockResult({ locked: false, succeeded: [], failed: [{ github_user: '', error: err.message }] });
    } finally {
      this._view.setLockLoading(false);
      this._refreshRepoInfo({ force: false });
    }
  }

  async _unlockAssignment({ skipConfirm = false } = {}) {
    if (!skipConfirm && !confirm('Reinstate write access to all student repos and publish this assignment?')) return;
    this._view.setUnlockLoading(true);
    try {
      const result = await this._model.unlockAssignment(this._assignmentId);
      this._view.showUnlockResult(result);
      if (result.unlocked) {
        const data = await this._model.getAssignment(this._assignmentId);
        this._view.render(data);
        this._bindViewHandlers();
      }
    } catch (err) {
      this._view.showUnlockResult({ unlocked: false, succeeded: [], failed: [{ github_user: '', error: err.message }] });
    } finally {
      this._view.setUnlockLoading(false);
      this._refreshRepoInfo({ force: false });
    }
  }

  async _openSolution({ skipConfirm = false } = {}) {
    if (!skipConfirm && !confirm('Grant all claimed students read access to the solution repo?')) return;
    this._view.setOpenSolutionLoading(true);
    try {
      const result = await this._model.openSolution(this._assignmentId);
      this._view.showOpenSolutionResult(result);
      if (result.opened) {
        const data = await this._model.getAssignment(this._assignmentId);
        this._view.render(data);
        this._bindViewHandlers();
      }
    } catch (err) {
      this._view.showOpenSolutionResult({ opened: false, succeeded: [], failed: [{ github_user: '', error: err.message }] });
    } finally {
      this._view.setOpenSolutionLoading(false);
      this._refreshRepoInfo({ force: false });
    }
  }

  async _closeSolution({ skipConfirm = false } = {}) {
    if (!skipConfirm && !confirm('Revoke student access to the solution repo?')) return;
    this._view.setCloseSolutionLoading(true);
    try {
      const result = await this._model.closeSolution(this._assignmentId);
      this._view.showCloseSolutionResult(result);
      if (result.closed) {
        const data = await this._model.getAssignment(this._assignmentId);
        this._view.render(data);
        this._bindViewHandlers();
      }
    } catch (err) {
      this._view.showCloseSolutionResult({ closed: false, succeeded: [], failed: [{ github_user: '', error: err.message }] });
    } finally {
      this._view.setCloseSolutionLoading(false);
      this._refreshRepoInfo({ force: false });
    }
  }

  async _resendInvites() {
    if (!confirm('Re-invite every student who can\'t access their repo and has no pending invitation?')) return;
    this._view.setResendInvitesLoading(true);
    try {
      const result = await this._model.resendInvites(this._assignmentId);
      this._view.showResendInvitesResult(result);
      await this._refreshRepoInfo({ force: true });
    } catch (err) {
      this._view.showResendInvitesResult({ resent: [], failed: [{ github_user: '', error: err.message }] });
    } finally {
      this._view.setResendInvitesLoading(false);
    }
  }

  async _updateStaleRepos() {
    if (!confirm('Push current template to all stale student repos?')) return;
    this._view.setUpdateStaleReposLoading(true);
    try {
      const result = await this._model.updateStaleRepos(this._assignmentId);
      this._view.showUpdateStaleReposResult(result);
      await this._refreshRepoInfo({ force: true });
    } catch (err) {
      this._view.showRepoInfoError(err.message);
    } finally {
      this._view.setUpdateStaleReposLoading(false);
    }
  }

  async _refreshRepoInfo({ force = false } = {}) {
    this._view.setRepoInfoLoading(true);
    try {
      const result = await this._model.getRepoInfo(this._assignmentId, { force });
      this._view.updateRepoInfo(result.repoInfo, { cached: result.cached ?? false, fetchedAt: result.fetchedAt ?? null });
    } catch (err) {
      this._view.showRepoInfoError(err.message);
    } finally {
      this._view.setRepoInfoLoading(false);
    }
  }
}

new AssignmentDetailController().init();
