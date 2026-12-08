# poll

Live polling app for classroom use. Instructors start sessions and post questions; students submit answers in real time.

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
| `ACCESS_LOG`                   | no       | `~/Documents/poll-data/access.log`        | Aggregate request metrics log (ts/status/latency only, no PII); used by the ops dashboard |
| `SESSION_IDLE_TIMEOUT_MINUTES` | no       | `60`                                      | Auto-end session after N minutes of inactivity              |
| `RESEND_API_KEY`               | no*      | -                                         | API key from [resend.com](https://resend.com) used to email the end-of-session report |
| `REPORT_FROM_EMAIL`            | no       | `polls@visheshk.org`                      | From address for the report email (must be on a domain verified in Resend) |
| `REPORT_EMAIL`                 | no       | `visheshk@uw.edu`                         | Recipient of the end-of-session report                       |

\* `RESEND_API_KEY` is only required if a session actually ends with submissions to report; if unset, sending fails and is logged but does not affect the app.

### Session report email

When a polling session ends (explicit "end", or idle timeout), if at least two students submitted at least one answer, poll emails `REPORT_EMAIL` the total number of questions asked in that session, plus a CSV attachment of `github_username,questions_answered,fraction_answered` — the number of distinct questions each student answered and that number as a fraction of the total (2 decimal places). It is sent via the [Resend](https://resend.com) API (see [mailer.mjs](server/mailer.mjs)).

## Key routes

| Method     | Path                   | Description                                              |
| ---------- | ---------------------- | -------------------------------------------------------- |
| `GET/POST` | `/api/poll/session`    | Get or start/end a polling session (POST: admin only)    |
| `GET/POST` | `/api/poll/question`   | Get or set the live question (POST: admin only)          |
| `GET/POST` | `/api/poll/submission` | Get submissions (admin: all, student: own) or submit an answer |
| `POST`     | `/api/code/run`        | Proxy code execution to the code service                 |
| `GET`      | `/show/*`              | Embeddable read-only question display (no auth required) |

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
