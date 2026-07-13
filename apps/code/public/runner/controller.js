import { RunnerModel, LANGUAGES, applyUrlParams } from './model.js?v=2';
import { RunnerView }             from './view.js?v=2';

class RunnerController {
  constructor() {
    this.model = new RunnerModel();
    this.view  = new RunnerView();
    this._init();
  }

  _init() {
    this.view.populateLanguages(LANGUAGES);
    const autoRun = applyUrlParams(new URLSearchParams(location.search), this.view);
    this.view.onRun(() => this._onRun());
    this.model.getMe().then(user => this.view.showUser(user));
    if (autoRun) this._onRun();
  }

  async _onRun() {
    if (!this.view.getCode().trim()) return;
    this.view.setLoading(true);
    const stdin = this.view.getStdin();
    try {
      const { output, exitCode } = await this.model.run(this.view.getLanguage(), this.view.getCode(), this.view.getArgs(), stdin);
      this.view.showOutput(output, exitCode, stdin);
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
