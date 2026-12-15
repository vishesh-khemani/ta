import { RunnerModel, languagesFor, applyUrlParams, getSyncTarget } from './model.js?v=14';
import { RunnerView }                                     from './view.js?v=15';

class RunnerController {
  constructor() {
    this.model = new RunnerModel();
    this.view  = new RunnerView();
    this._init();
  }

  async _init() {
    const user = await this.model.getMe().catch(() => null);
    this.view.showUser(user);
    const languages = languagesFor(user);
    this.view.populateLanguages(languages);
    const params = new URLSearchParams(location.search);
    const autoRun = applyUrlParams(params, this.view, languages);
    this._initSync(getSyncTarget(params));
    this.view.onRun(() => this._onRun());
    if (autoRun) this._onRun();
  }

  // Posts edits back to the poll page that opened this window, so the student's
  // poll answer stays in step with the playground.
  _initSync(target) {
    if (!target || !window.opener) return;
    this.view.showSyncHint();
    let timer;
    this.view.onCodeChange(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!window.opener || window.opener.closed) return;
        if (this.view.getLanguage() !== target.language) return;
        window.opener.postMessage({ type: 'playground-sync', token: target.token, code: this.view.getCode() }, target.origin);
      }, 300);
    });
  }

  async _onRun() {
    if (!this.view.getCode().trim()) return;
    this.view.setLoading(true);
    const stdin = this.view.getStdin();
    try {
      const { stdout, stderr, exitCode, files, commands } = await this.model.run(this.view.getLanguage(), this.view.getCode(), this.view.getArgs(), stdin, this.view.getFiles(), this.view.getSources());
      this.view.showOutput(stdout, stderr, exitCode, stdin, files ?? [], commands ?? []);
    } catch (err) {
      const msg = err.status === 429
        ? 'Too many concurrent executions. Try again shortly.'
        : (err.output ?? err.error ?? 'Unexpected error.');
      this.view.showError(msg, stdin);
    } finally {
      this.view.setLoading(false);
    }
  }
}

new RunnerController();
