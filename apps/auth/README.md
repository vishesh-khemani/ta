# auth

GitHub OAuth provider for the monorepo. Issues JWTs, manages user sessions, and persists user records in SQLite.

## Setup

```sh
cp .env.example .env
# fill in env vars (see below)
npm install
npm run setup-db
npm run dev
```

## Environment variables

| Variable | Required | Default | Description |
| -------- | -------- | ------- | ----------- |
| `GH_CLIENT_ID` | yes | - | GitHub OAuth app client ID |
| `GH_CLIENT_SECRET` | yes | - | GitHub OAuth app client secret |
| `JWT_SECRET` | yes | - | Shared JWT signing secret (used by all apps) |
| `PORT` | yes | - | Port to listen on (3003 in production) |
| `DB_PATH` | no | `~/Documents/auth-data/auth.db` | SQLite database path |
| `COOKIE_DOMAIN` | no | - | Parent domain (e.g. `.visheshk.org`) for the `auth_user` cookie that lets other apps notice an account switch. Unset disables it. |
| `ADMIN_USERNAMES` | no | `vishesh-khemani` | Comma-separated list of admin GitHub usernames |

## Key routes

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET` | `/auth/login` | Redirect to GitHub OAuth (`?switch=1` skips the existing session and shows GitHub's account picker) |
| `GET` | `/auth/callback` | GitHub OAuth callback; sets JWT cookie |
| `POST` | `/api/auth/logout` | Clear session and cookie |
| `GET` | `/api/auth/me` | Current user from JWT |
| `GET` | `/logs/access` | Access log viewer (admin only) |

Other apps redirect unauthenticated users here via the `authMiddleware` in `shared/`.

## Tests

```sh
node --test   # 30 tests
```
