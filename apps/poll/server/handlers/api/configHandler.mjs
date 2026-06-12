export class ConfigHandler {
  constructor({ canRun, adminUsernames = new Set() }) {
    this.canRun         = canRun;
    this.adminUsernames = adminUsernames;
  }

  handle() {
    return (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        canRun:         this.canRun,
        adminUsernames: [...this.adminUsernames],
      }));
    };
  }
}
