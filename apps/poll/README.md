# poll

Live polling app for classroom use. Instructors start sessions and post questions; students submit answers in real time. Tracks engagement history and generates attendance stats.

## Setup

```sh
cp .env.example .env
# fill in env vars (see below)
npm install
npm run dev
```

## Environment variables

| Variable                       | Required | Default                                   | Description                                                 |
| ------------------------------ | -------- | ----------------------------------------- | ----------------------------------------------------------- |
| `APP_URL`                      | yes      | -                                         | Public URL of this app (used for auth redirects)            |
| `JWT_SECRET`                   | yes      | -                                         | Shared JWT signing secret                                   |
| `PORT`                         | yes      | -                                         | Port to listen on (3004 in production)                      |
| `AUTH_URL`                     | no       | `https://auth.visheshk.org`               | Public URL of the auth service                              |
| `AUTH_INTERNAL_URL`            | no       | `http://localhost:3003`                   | Internal URL of the auth service                            |
| `CODE_INTERNAL_URL`            | no       | -                                         | Internal URL of the code service (enables coding questions) |
| `ADMIN_USERNAMES`              | no       | `vishesh-khemani`                         | Comma-separated admin GitHub usernames                      |
| `ENGAGEMENT_LOG`               | no       | `~/Documents/poll-data/engagement.ndjson` | NDJSON engagement log path                                  |
| `ENGAGEMENT_LOG_MAX_AGE_DAYS`  | no       | `15`                                      | Prune entries older than N days                             |
| `ACCESS_LOG`                   | no       | `~/Documents/poll-data/access.log`        | Access log path                                             |
| `SESSION_IDLE_TIMEOUT_MINUTES` | no       | `60`                                      | Auto-end session after N minutes of inactivity              |

## Key routes

| Method     | Path                   | Description                                              |
| ---------- | ---------------------- | -------------------------------------------------------- |
| `GET/POST` | `/api/poll/session`    | Get or start/end a polling session (POST: admin only)    |
| `GET/POST` | `/api/poll/question`   | Get or set the live question (POST: admin only)          |
| `GET/POST` | `/api/poll/submission` | Get submissions or submit an answer                      |
| `GET`      | `/api/poll/stats`      | Engagement stats (admin only)                            |
| `POST`     | `/api/code/run`        | Proxy code execution to the code service                 |
| `GET`      | `/show/*`              | Embeddable read-only question display (no auth required) |
| `GET`      | `/logs/access`         | Access log (admin only)                                  |

## Slidev addon

`slidev-addon/` is a Vue component for embedding poll questions in Slidev presentations. See [slidev-addon/README.md](slidev-addon/README.md).

## Tests

Unit tests (picked up by the pre-commit hook):

```sh
node --test
```

Browser (Playwright) tests - first-time setup:

```sh
npm install
npm run install:browsers   # installs Chromium
```

Then run:

```sh
npm run test:ui
```

Playwright starts the server on port 14004 with a test JWT secret. Each test injects its own signed cookie - admin tests use `vishesh-khemani` (the default `ADMIN_USERNAMES`), student tests use `test-student` (a regular user). No running auth service or `.env` file is needed.

To run against the deployed server instead, set `BASE_URL`, `JWT_SECRET`, `TEST_ADMIN_USERNAME`, and `TEST_ADMIN_NAME` - no local server will be started:

```sh
BASE_URL=http://localhost:3004 \
JWT_SECRET=<real-secret> \
npm run test:ui
```

Use `localhost:3004` rather than the public Cloudflare URL. Going through Cloudflare can cause failures for several reasons:
- Cloudflare may add bot-protection challenges or redirects that the headless browser doesn't handle.
- Additional round-trip latency can cause async page state (e.g. fetched session data) to not be ready when assertions run.
- Cookie domain matching is stricter over HTTPS and can silently drop injected cookies.

The deploy workflow (`serve-poll.yml`) runs this automatically after starting the server, using GitHub secrets.
