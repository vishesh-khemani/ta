# hw

Assignment management for courses. Tracks course rosters by GitHub username, creates assignment repos from templates on GitHub, and manages collaborator access.

## Setup

```sh
cp .env.example .env
# fill in env vars (see below)
npm install
npm run dev
```

## Environment variables

| Variable            | Required | Default                          | Description                                                       |
| ------------------- | -------- | -------------------------------- | ----------------------------------------------------------------- |
| `APP_URL`           | yes      | -                                | Public URL of this app                                            |
| `JWT_SECRET`        | yes      | -                                | Shared JWT signing secret                                         |
| `PORT`              | no       | `3006`                           | Port to listen on                                                 |
| `ADMIN_USERNAMES`   | no       | `vishesh-khemani`                | Comma-separated admin GitHub usernames                            |
| `GITHUB_TOKEN`      | no       | -                                | GitHub personal access token for repo operations                  |
| `COURSES_DB`        | no       | `~/Documents/hw-data/courses.db` | SQLite database path                                              |
| `AUTH_URL`          | no       | `https://auth.visheshk.org`      | Public URL of the auth service                                    |
| `AUTH_INTERNAL_URL` | no       | `http://localhost:3003`          | Internal URL of the auth service                                  |
| `ACCESS_LOG`        | no       | `~/Documents/hw-data/access.log` | Access log path                                                   |

## Key routes

Most routes are admin-only. Graders (roster role `TA` or `Teacher`, case-insensitive) may also read their own courses via `GET /api/courses/:id`, `GET /api/courses/:id/assignments` (full list, including unpublished) and `GET /api/assignments/:id`.

Assignment status flow: `UNPUBLISHED` → `PREVIEW` → `PUBLISHED` → `LOCKED` → `SOLUTION`. In `PREVIEW`, only the course's `solution_github_user` can see and accept the assignment, so the solution repo can be set up before students get access.

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET/POST` | `/api/courses` | List or create courses |
| `GET` | `/api/grader-courses` | Course ids the caller may grade (all for admins; otherwise courses where their roster role is `TA` or `Teacher`). Used by grade |
| `GET/PATCH` | `/api/courses/:id` | Get or update a course |
| `GET` | `/api/courses/:id/people` | List people enrolled in course |
| `POST` | `/api/courses/:id/people` | Add a person to a course by GitHub username |
| `DELETE` | `/api/courses/:id/people/:personId` | Remove a person from a course |
| `GET` | `/api/courses/:id/assignments` | List assignments |
| `POST` | `/api/courses/:id/assignments` | Create an assignment |
| `GET/PATCH/DELETE` | `/api/assignments/:id` | Manage an assignment. `DELETE` only works while `UNPUBLISHED` or `PREVIEW` (also removes its acceptances) |
| `POST` | `/api/assignments/:id/accept` | Create GitHub repos for all students |
| `POST` | `/api/assignments/:id/resend-invites` | Re-invite students who lack repo access and have no live GitHub invitation (expired invites are replaced) |
| `POST` | `/api/assignments/:id/lock` | Lock all student repos |
| `POST` | `/api/assignments/:id/open-solution` | Push solution to repos |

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

Playwright starts the server on port 14006 with a test JWT secret. Each test injects its own signed cookie - admin tests use `vishesh-khemani` (the default `ADMIN_USERNAMES`), student tests use `test-student` (a regular user). No GitHub credentials or `.env` file are needed.

To run against the deployed server instead, set `BASE_URL` and `JWT_SECRET` - no local server will be started:

```sh
BASE_URL=http://localhost:3006 \
JWT_SECRET=<real-secret> \
npm run test:ui
```

Use `localhost:3006` rather than the public Cloudflare URL. Going through Cloudflare can cause failures for several reasons:
- Cloudflare may add bot-protection challenges or redirects that the headless browser doesn't handle.
- Additional round-trip latency can cause async page state to not be ready when assertions run.
- Cookie domain matching is stricter over HTTPS and can silently drop injected cookies.

The deploy workflow (`serve-hw.yml`) runs this automatically after starting the server, using GitHub secrets.
