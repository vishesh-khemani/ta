# ta

Monorepo for personal web apps. Each app runs as an independent PM2 process behind a shared GitHub OAuth auth service.

## Apps

| App | Port | Description |
| --- | ---- | ----------- |
| `auth` | 3003 | GitHub OAuth provider - issues JWTs, manages sessions |
| `poll` | 3004 | Live polling for classroom use - sessions, questions, submissions |
| `code` | 3005 | Sandboxed code execution in Docker containers |
| `hw` | 3006 | Assignment management - GitHub Classroom integration |
| `grade` | 3007 | Grading interface - clone repos, run tests, score submissions |

## Structure

```
apps/
  auth/                   # GitHub OAuth service
  poll/                   # Live polling app
    slidev-addon/         # Slidev Vue component for embedding polls in presentations
  code/                   # Code execution service (requires Docker)
  hw/                     # Homework/assignment management
  grade/                  # Grading interface
shared/
  server/
    router.mjs            # HTTP router
    httpServer.mjs        # HTTP server wrapper
    authMiddleware.mjs    # JWT + GitHub OAuth SSO middleware
    accessLog.mjs         # Access log middleware factory
    handlers/
      fileHandler.mjs     # Static file serving
launchd/                  # macOS PM2 health monitor (iMessage alerts)
ops/                      # R2 backups (Litestream), standby failover, uptime checks
hooks/
  pre-commit              # Runs all test suites before commit
.github/workflows/
  serve-all.yml          # deploys all services in dependency order
  serve-auth.yml
  serve-poll.yml
  serve-code.yml
  serve-hw.yml
  serve-grade.yml
  serve-litestream.yml    # streams the SQLite databases to Cloudflare R2
```

## Running an app

```sh
cd apps/<name>
cp .env.example .env
# fill in required env vars (see each app's README)
npm install
npm run dev
```

The `auth` app also requires `npm run setup-db` after install.

## Tests

```sh
cd shared && node --test        # 39 tests
cd apps/auth && node --test     # 30 tests
cd apps/poll && node --test
cd apps/code && node --test
cd apps/hw && node --test
cd apps/grade && node --test
cd launchd && node --test
```

The poll app also has Playwright browser tests (not run by the hook):

```sh
cd apps/poll
npm run install:browsers   # first time only
npm run test:ui            # runs against a local server
```

The poll deploy workflow also runs these against the live server after deployment. See [apps/poll/README.md](apps/poll/README.md) for how to run them manually against the deployed URL.

The pre-commit hook at `hooks/pre-commit` runs all unit suites. Install it:

```sh
cp hooks/pre-commit .git/hooks/pre-commit
```

## Deployment

GitHub Actions with a self-hosted runner and PM2. Each app has a manually-triggered workflow (`workflow_dispatch`). Use `serve-all.yml` to deploy all services at once in dependency order: `auth` first, then `hw` + `code` in parallel, then `grade` + `poll`.

**Shared secrets** (Settings - Secrets):

| Name | Required by |
| ---- | ----------- |
| `JWT_SECRET` | all apps |
| `GH_CLIENT_ID` | auth |
| `GH_CLIENT_SECRET` | auth |
| `GITHUB_TOKEN` | hw, grade |
| `TEST_ADMIN_USERNAME` | poll (post-deploy e2e) |
| `TEST_ADMIN_NAME` | poll (post-deploy e2e) |
| `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | litestream |
| `BACKUP_PING_URL` | litestream (hourly backup check → Healthchecks.io) |

**Process monitoring**: `launchd/` runs a health check every 60 seconds and sends iMessage alerts on state changes. See [launchd/README.md](launchd/README.md). Every app also answers `GET /healthz` without auth, for UptimeRobot.

**Backups and failover**: the databases stream to Cloudflare R2, and a standby Mac can take over when the mini is down. See [ops/README.md](ops/README.md).
