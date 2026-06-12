# shared

Modules used by every app in this monorepo. Apps import directly via relative paths - no package manager magic.

## Modules

### `server/router.mjs`
Simple HTTP router. Add global middleware with `addGlobal` (runs on every request; return truthy to stop processing) and routes with `addRoute(methods, urlPredicate, handler)`.

### `server/httpServer.mjs`
Thin wrapper around Node's `http.createServer`. `listen(port)` returns a Promise.

### `server/authMiddleware.mjs`
JWT auth middleware for client apps (not the auth service itself). Checks for a valid JWT in order: `?token=` URL param → `Authorization: Bearer` header → HttpOnly cookie → SSO fast-path against the auth service. Redirects unauthenticated requests to the auth service login page.

### `server/handlers/fileHandler.mjs`
Serves static files. Requires `publicDir` in the constructor. Maps file extensions to MIME types; falls back to `application/octet-stream`. Returns 404 for missing files and blocks path traversal.

### `server/accessLog.mjs`
Middleware factory that logs requests to a file (NDJSON - timestamp, method, path, user, status). Pass `{ logPath, getUserFromReq }` to the factory function.

## Usage

```js
import { Router }             from '../../../shared/server/router.mjs';
import { HttpServer }         from '../../../shared/server/httpServer.mjs';
import { FileHandler }        from '../../../shared/server/handlers/fileHandler.mjs';
import { makeAuthMiddleware } from '../../../shared/server/authMiddleware.mjs';
```

Adjust the number of `../` to match the depth of the importing file.

## Tests

```sh
cd shared && node --test   # 39 tests
```
