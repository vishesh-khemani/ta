# webapp-template

Starter template for Node.js webapps with GitHub OAuth auth, access logging, and static file serving. Used as the base for apps like `auth`, `code`, `poll`.

## Stack

- Node.js 22+ (native ES modules, no build step)
- No framework - custom router and HTTP server
- `dotenv` only external dependency

## Structure

```
server/
  main.mjs               # Entry point - wire up routes here
  router.mjs             # Request routing
  httpServer.mjs         # HTTP server wrapper
  authMiddleware.mjs     # JWT + GitHub OAuth SSO
  crash-notifier.mjs     # PM2 health monitor (iMessage alerts)
  handlers/
    fileHandler.mjs      # Static file serving from public/
  store/
    usageStore.mjs       # NDJSON append-only event log (for app use)
public/
  index.html             # Landing page
  logs/access/
    index.html           # Admin access log viewer
test/
  router.test.mjs
  usageStore.test.mjs
```

## Setup

```sh
cp .env.example .env
# fill in JWT_SECRET (must match auth service)
npm install
npm run dev
```

## Environment variables

| Variable          | Default                                  | Required | Description                                                  |
| ----------------- | ---------------------------------------- | -------- | ------------------------------------------------------------ |
| `APP_NAME`        | `app`                                    | No       | Used for cookie name, PM2 process name, and default data dir |
| `PORT`            | `4999`                                   | No       | HTTP port                                                    |
| `AUTH_URL`        | `https://auth.visheshk.org`              | No       | GitHub OAuth auth service URL                                |
| `APP_URL`         | -                                        | Yes      | Public URL of this app (for OAuth redirects)                 |
| `JWT_SECRET`      | -                                        | Yes      | HMAC secret shared with auth service                         |
| `ADMIN_USERNAMES` | -                                        | No       | Comma-separated GitHub usernames with admin access           |
| `ACCESS_LOG`      | `~/Documents/{APP_NAME}-data/access.log` | No       | Access log path                                              |
| `CORS_ORIGIN`     | -                                        | No       | Comma-separated allowed CORS origins                         |
| `NOTIFY_PHONE`    | -                                        | No       | Phone number for iMessage crash alerts                       |

## Auth

All routes require authentication via JWT issued by the auth service at `AUTH_URL`. The middleware checks (in order): `?token=` URL param, `Authorization: Bearer` header, HttpOnly cookie, then SSO fast-path against the auth service session. Unauthenticated requests redirect to `AUTH_URL/auth/login`.

## Built-in routes

- `GET /api/me` - current user info + `isAdmin` flag
- `GET /logs/access` - access log entries (admin only)
- `GET /**` - static files from `public/`

Add app-specific routes in `server/main.mjs` after the `authMiddleware` line.

## Creating a new app from this template

1. Create a new repo on GitHub using this one as the template (or clone and push to a fresh remote).
2. Set `APP_NAME` to your app's name (e.g. `poll`) everywhere:
   - `.env` - `APP_NAME=poll`
   - GitHub repo variable `APP_NAME=poll` (used by the deploy workflow)
3. Update `APP_URL` in `.env` and the `APP_URL` secret in GitHub.
4. Add your routes in `server/main.mjs` after the `authMiddleware` line.
5. Replace `public/index.html` with your app's UI.

## Merging template changes into a downstream app

Each downstream app is an independent repo, so pulling in template improvements is a manual merge. Add this repo as a remote once:

```sh
git remote add template git@github.com:vishesh-khemani/webapp-template.git
```

Then, whenever you want to pull in changes:

```sh
git fetch template
git merge template/main --allow-unrelated-histories
```

Resolve any conflicts - app-specific files (`server/main.mjs`, `public/index.html`, `.env.example`) will almost always conflict and you should keep your app's version. Pure infra files (`router.mjs`, `authMiddleware.mjs`, `fileHandler.mjs`, etc.) should be safe to accept from the template.

## Deployment

Uses GitHub Actions with a self-hosted runner and PM2.

**Self-hosted runner setup** (one-time per machine):

1. Go to the repo's Settings - Actions - Runners - New self-hosted runner.
2. Follow the instructions to download and configure the runner on the host machine.
3. Start it as a service so it survives reboots:
   ```sh
   ./svc.sh install
   ./svc.sh start
   ```

**Repository variable** (Settings - Variables):

| Name       | Example                       |
| ---------- | ----------------------------- |
| `APP_NAME` | `webapp`                      |
| `PORT`     | `3999`                        |
| `APP_URL`  | `https://webapp.visheshk.org` |

**Repository secrets** (Settings - Secrets):

| Name           | Required | Notes                                  |
| -------------- | -------- | -------------------------------------- |
| `JWT_SECRET`   | Yes      | Must match the auth service            |
| `NOTIFY_PHONE` | No       | Phone number for iMessage crash alerts |

```sh
npm test   # 25 tests
```
