# code

Sandboxed code execution service. Runs user-submitted code in isolated Docker containers with strict resource limits (0.5 CPUs, 256 MB RAM, read-only filesystem, no network). Used by the poll app for coding questions and available as a standalone runner.

Supported languages: Python, JavaScript, Java, ToyScript (custom JAR-based language).

**Requires Docker.**

## Setup

```sh
cp .env.example .env
# fill in env vars (see below)
npm install
npm run dev
# Docker daemon must be running
```

## Environment variables

| Variable | Required | Default | Description |
| -------- | -------- | ------- | ----------- |
| `APP_URL` | yes | - | Public URL of this app |
| `JWT_SECRET` | yes | - | Shared JWT signing secret |
| `PORT` | no | `3005` | Port to listen on |
| `AUTH_URL` | no | `https://auth.visheshk.org` | Public URL of the auth service |
| `AUTH_INTERNAL_URL` | no | `http://localhost:3003` | Internal URL of the auth service |
| `ADMIN_USERNAMES` | no | - | Comma-separated admin GitHub usernames |
| `CORS_ORIGIN` | no | - | Allowed CORS origins (comma-separated) |
| `USAGE_LOG` | no | `~/Documents/code-data/usage.log` | NDJSON usage log path |
| `USAGE_LOG_MAX_AGE_DAYS` | no | `90` | Prune entries older than N days |
| `ACCESS_LOG` | no | `~/Documents/code-data/access.log` | Access log path |

## Key routes

| Method | Path | Description |
| ------ | ---- | ----------- |
| `POST` | `/api/run` | Execute code (requires auth; max 10 concurrent) |
| `GET` | `/api/usage` | Execution usage stats (admin only) |
| `GET` | `/api/me` | Current user |
| `GET` | `/logs/access` | Access log (admin only) |

## Tests

```sh
node --test
```
