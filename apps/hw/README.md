# hw

Assignment management for courses. Links Canvas LMS data with GitHub Classroom repositories - syncs student enrollments from Canvas, creates assignment repos from templates on GitHub, and manages collaborator access.

## Setup

```sh
cp .env.example .env
# fill in env vars (see below)
npm install
npm run dev
```

## Environment variables

| Variable | Required | Default | Description |
| -------- | -------- | ------- | ----------- |
| `APP_URL` | yes | - | Public URL of this app |
| `JWT_SECRET` | yes | - | Shared JWT signing secret |
| `PORT` | no | `3006` | Port to listen on |
| `ADMIN_USERNAMES` | no | `vishesh-khemani` | Comma-separated admin GitHub usernames |
| `CANVAS_API_URL` | no | - | Canvas instance URL (e.g. `https://lwtech.instructure.com`) |
| `CANVAS_API_TOKEN` | no | - | Canvas API token |
| `GITHUB_TOKEN` | no | - | GitHub personal access token for repo operations |
| `COURSES_DB` | no | `~/Documents/hw-data/courses.db` | SQLite database path |
| `AUTH_URL` | no | `https://auth.visheshk.org` | Public URL of the auth service |
| `AUTH_INTERNAL_URL` | no | `http://localhost:3003` | Internal URL of the auth service |
| `ACCESS_LOG` | no | `~/Documents/hw-data/access.log` | Access log path |

## Key routes

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET/POST` | `/api/courses` | List or create courses |
| `GET/PATCH` | `/api/courses/:id` | Get or update a course |
| `GET` | `/api/courses/:id/people` | List people enrolled in course |
| `POST` | `/api/courses/:id/refresh-people` | Sync enrollment from Canvas |
| `GET` | `/api/courses/:id/assignments` | List assignments |
| `POST` | `/api/courses/:id/assignments` | Create an assignment |
| `GET/PATCH/DELETE` | `/api/assignments/:id` | Manage an assignment |
| `POST` | `/api/assignments/:id/accept` | Create GitHub repos for all students |
| `POST` | `/api/assignments/:id/lock` | Lock all student repos |
| `POST` | `/api/assignments/:id/open-solution` | Push solution to repos |

## Tests

```sh
node --test
```
