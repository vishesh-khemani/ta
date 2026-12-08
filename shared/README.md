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

### `server/dockerSandbox.mjs`
Locked-down Docker execution for untrusted code: `--network none`, capped cpu/pids, `--cap-drop ALL`, `--security-opt no-new-privileges`, read-only root filesystem with a writable `/tmp` tmpfs. `checkDockerAvailable()` logs a startup warning if the `docker` CLI isn't reachable. `dockerRun(image, tmpDir, cmd, timeout, memory, extraFlags, stdin)` bind-mounts `tmpDir` at `/sandbox` and returns `{ output, exitCode }` (exit code `124` on timeout). `shWithArgs(script, args)` builds a `sh -c` invocation that passes `args` as real argv entries (not string-interpolated) to avoid shell injection. Used by `apps/code`'s playground runner and the shared test runners (`server/tests/`). Overridable flags in `extraFlags` (`--cpus`, `--pids-limit`) replace the base values (`mergeFlags`).

### `server/tests/`
Test runners shared by grade and hw. `runTests(repoDir)` picks Maven (`pom.xml`) or GoogleTest (`CMakeLists.txt`) and returns `{ packages: [{ name, suites: [{ name, cases }] }], run_error }`. Both run student code only inside `dockerSandbox.mjs`. Maven runs offline against a read-only cache (`M2_CACHE_DIR`), and the repo's `.mvn/` and wrapper are stripped first. GoogleTest builds every non-test source with `g++`. Files that define a global `main()` (a standalone program, or a graded file a student added a `main` to) are compiled on their own with that `main` renamed, and the link uses `--gc-sections`. So the rest of such a file still links into the tests, a program calling unwritten code doesn't break the build, and a program file that doesn't compile is left out, with its errors shown only if the link fails (`renamedMainScript`). `definesMain` only counts a `main` at global scope, not one inside a namespace or class. `warmMavenCache(templateDir)` fills that cache by running a **trusted template's** build on the host with network. Failure messages are XML-decoded and truncated to 4 KB.

`mainRunner.mjs` runs a program instead of tests (hw's "Run program"). `findMainClasses(repoDir)` lists the runnable programs as `{ path, className, projectDir, language }`: Java classes with `static void main(String[])` under each Maven project's `src/main/java` (`className` fully qualified), and C++ files in each CMake project, other than `*_test` files, that define `main()` (`className` is the file's path in its project). `runMain(repoDir, { path, args, stdin })` copies that project to scratch and builds and runs it in one sandboxed container. Java uses `mvn -o compile` against the same read-only cache, then `java -cp target/classes <class>`. C++ uses `g++ -std=c++17` (`gcc:13`) on the program's file plus every other non-test source, the same set the GoogleTest runner links, with the other files' `main`s renamed the same way. It returns `{ stdout, stderr, output, exitCode, compileFailed, className }`, with the compiler's log in `stderr` only when compiling failed. Runs stop after 90 s (exit `124`). `checkRunInput` limits args to 20 strings of up to 1000 characters and stdin to 64 KB.

### `server/repoFiles.mjs`
Safe access to files in a cloned repo: `buildTree`, `readRepoFile` (returns `{ content }`, `{ binary }` or `{ tooBig }`), `writeRepoFile` (overwrite only, 1 MB cap) and `normalizeRepoPath`. Paths that escape the repo, go into `.git/` or go through a symlink throw `RepoPathError` with an HTTP status.

### `server/accessLog.mjs`
Middleware factory. `makeAccessLog({ logPath, getUser, adminUsernames, maxSizeBytes, maxRotations })` returns `{ middleware, handler }`.

- `middleware` logs each request to stdout (`console.log`) and appends a JSON line to `logPath`. Each entry includes: `ts`, `method`, `path`, `github_username`, `status`, `latencyMs`, `ip`.
- `handler` serves an admin-only log viewer at `/logs/access`. Browser requests get a filterable/sortable HTML UI; requests with `Accept: application/json` or `?format=json` get a JSON array. Supports query params: `user`, `method`, `path`, `status`, `from`, `to`, `sort`, `order`, `limit`.
- Rotation: when the log file exceeds `maxSizeBytes` (default 10 MB) it is shifted to `.1`–`.N` (default 5 rotated files). Oldest rotation is deleted when a new one is created.
- `getUser` defaults to `(req) => req.user?.github_username ?? null` (works for all client apps). The auth app overrides it with a session-based lookup.

### `client/`
Browser files that `FileHandler` serves from the site root (`/common.css`, `/user.js`, …) when an app's own `public/` doesn't have them.

- `testResults.js`: `renderTestHierarchy(packages)`, `testSummaryText/Class(result)` and `escapeHtml`, for test-runner results (grade's student page and hw's workspace).
- `fileTree.js`: `renderFileTree(nodes, { fileExtra, dirExtra })` for `repoFiles.buildTree` output, plus `autoExpandDir`.
- `codeEditor.js` / `codeEditor.css`: the CodeMirror 5 editor used by the code runner and poll coding answers. `new CodeEditor(textarea, { language, onRun, resizable, plainToggle })` replaces a textarea; `setLanguage()` switches highlighting and fills an empty editor with the Java/C++ skeleton the code service requires (`TEMPLATES`); `setMode()` switches highlighting only, `setReadOnly()` toggles editing and `load()` replaces the content without keeping undo history. Pages must load CodeMirror and its mode/hint addons from the CDN first, and call `refresh()` after showing an editor that was created hidden. For screen readers, the editor uses CodeMirror's `contenteditable` input (the code itself is the editable, readable region), takes its `aria-label` from the textarea's `<label>` (or its own `aria-label`), and lets Esc leave the editor because Tab indents. `plainToggle: true` (runner and poll) adds a "Plain text editor (screen-reader friendly)" checkbox before the editor. It swaps CodeMirror for the native textarea and is remembered per site in `localStorage` (`codeEditor.plain`); `?plain=1` turns it on too. Line widgets aren't shown in plain mode.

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
cd shared && node --test   # 87 tests
```
