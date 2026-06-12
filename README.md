# ta

Monorepo for personal web apps. Each app runs as an independent PM2 process behind a shared GitHub OAuth auth service.

## Apps

| App | Port | Description |
| --- | ---- | ----------- |
| `auth` | 3003 | GitHub OAuth provider - issues JWTs, manages sessions |
| `poll` | 3004 | Live polling for classroom use - sessions, questions, submissions |

Coming soon: `code`, `hw`, `grade`.

## Structure

```
apps/
  auth/                   # GitHub OAuth service
    server/main.mjs       # Entry point
    server/handlers/      # Route handlers
    server/state/         # SQLite DB, sessions, users
    public/               # OAuth popup, access log viewer
    test/
  poll/                   # Live polling app
    server/main.mjs       # Entry point
    server/handlers/      # Route handlers
    server/store/         # In-memory session/question/submission, NDJSON engagement log
    public/               # Admin dashboard, student polling UI, embeddable show view
    slidev-addon/         # Slidev Vue component for embedding polls in presentations
    test/
shared/
  server/
    router.mjs            # HTTP router
    httpServer.mjs        # HTTP server wrapper
    authMiddleware.mjs    # JWT + GitHub OAuth SSO (used by client apps)
    handlers/
      fileHandler.mjs     # Static file serving
launchd/                  # macOS PM2 health monitor (iMessage alerts)
.github/workflows/
  serve-auth.yml          # Deploy auth
```

## Running an app

```sh
cd apps/auth
cp .env.example .env
# fill in GH_CLIENT_ID, GH_CLIENT_SECRET, JWT_SECRET
npm install
npm run setup-db
npm run dev
```

## Tests

```sh
cd apps/auth && node --test   # 30 tests
```

## Adding a new app

1. Create `apps/<name>/` with `server/main.mjs`, `public/`, `test/`, and `package.json`.
2. Use these shared imports in `server/main.mjs`:
   ```js
   import { Router }             from '../../../shared/server/router.mjs';
   import { HttpServer }         from '../../../shared/server/httpServer.mjs';
   import { FileHandler }        from '../../../shared/server/handlers/fileHandler.mjs';
   import { makeAuthMiddleware } from '../../../shared/server/authMiddleware.mjs';
   ```
   Pass `publicDir` to `FileHandler`:
   ```js
   new FileHandler({ publicDir: resolve(__dirname, '../public') })
   ```
3. Copy `.github/workflows/serve-auth.yml` to `serve-<name>.yml` and update the path triggers and PM2 process name.

## Deployment

GitHub Actions with a self-hosted runner and PM2. Each app has its own workflow triggered on pushes to `apps/<name>/**` or `shared/**`.

**Repository secrets per app** (Settings - Secrets):

| Name              | Required | Notes |
| ----------------- | -------- | ----- |
| `JWT_SECRET`      | Yes      | Shared across all apps |
| `GH_CLIENT_ID`    | auth only | GitHub OAuth app |
| `GH_CLIENT_SECRET`| auth only | GitHub OAuth app |

**Process monitoring**: `launchd/` runs a health check every 60 seconds and sends iMessage alerts on state changes for all PM2 processes. See [launchd/README.md](launchd/README.md).
