# code

Sandboxed code execution service. Runs user-submitted code in isolated Docker containers with strict resource limits (0.5 CPUs, 256 MB RAM, read-only filesystem, no network). Used by the poll app for coding questions and available as a standalone runner.

Supported languages: Python, JavaScript, Java (multi-file), C++ (multi-file), C (multi-file, C11), ToyScript (custom JAR-based language), MIPS assembly, LEGv8 assembly, [ARM Cortex-M assembly](docs/armcortexm.md) (real QEMU boot of `stm32vldiscovery`/`cortex-m3`).

Only admins (`ADMIN_USERNAMES`) can use every language. Everyone else gets C, C++, Java and Python: the runner page lists only those, and `POST /api/run` answers any other language with 403 `language_not_allowed`. This also covers poll coding questions, because the poll app forwards the student's token.

**Requires Docker.**

## Setup

```sh
cp .env.example .env
# fill in env vars (see below)
npm install
npm run dev
# Docker daemon must be running
```

Every other language's Docker image is pulled automatically on first use. The `armcortexm`
language is the one exception — it runs against a locally built image, so build it once
before submitting `armcortexm` code:

```sh
docker build -t ta-qemu-arm-cortexm:latest apps/code/server/images/qemu-arm-cortexm
```

## Environment variables

| Variable                  | Required | Default                             | Description                              |
| ------------------------- | -------- | ----------------------------------- | ---------------------------------------- |
| `APP_URL`                 | yes      | -                                   | Public URL of this app                   |
| `JWT_SECRET`              | yes      | -                                   | Shared JWT signing secret                |
| `PORT`                    | no       | `3005`                              | Port to listen on                        |
| `AUTH_URL`                | no       | `https://auth.visheshk.org`         | Public URL of the auth service           |
| `AUTH_INTERNAL_URL`       | no       | `http://localhost:3003`             | Internal URL of the auth service         |
| `ADMIN_USERNAMES`         | no       | `vishesh-khemani`                   | Comma-separated admin GitHub usernames   |
| `CORS_ORIGIN`             | no       | `https://vishesh-khemani.github.io` | Allowed CORS origins (comma-separated)   |
| `USAGE_LOG`               | no       | `~/Documents/code-data/usage.log`   | NDJSON usage log path                    |
| `USAGE_LOG_MAX_AGE_DAYS`  | no       | `90`                                | Prune entries older than N days          |
| `ACCESS_LOG`              | no       | `~/Documents/code-data/access.log`  | Access log path                          |

## Key routes

| Method | Path | Description |
| ------ | ---- | ----------- |
| `POST` | `/api/run` | Execute code (requires auth; max 10 concurrent) |
| `GET` | `/api/usage` | Execution usage stats (admin only) |
| `GET` | `/api/me` | Current user |
| `GET` | `/logs/access` | Access log viewer (admin only) |

`POST /api/run` takes JSON `{ language, code, args?, stdin?, files?, sources? }`:

- `args`: array of command-line argument strings
- `stdin`: string fed to the program's standard input
- `files`: up to 10 `{ name, content }` text files written into the program's working directory before it runs, so it can open them by name (e.g. `new Scanner(new File("scores.txt"))`). Names are plain file names (letters, digits, `_`, `.`, `-`; no paths or leading dot) and can't reuse the source file's name (e.g. `Main.java`). The runner page's **Files** section fills this in.
- `sources` (Java, C++ and C only): up to 10 extra `{ name, content }` source files compiled together with `code`, which stays the entry file holding `main`. Java sources must end in `.java`, and all of them are passed to `javac`. C++ sources may end in `.cpp`, `.cc`, `.h` or `.hpp`; `.cpp`/`.cc` files are compiled and linked with the entry file (`code.cpp`), and headers are only written so `#include "list.h"` resolves. C works the same way with `.c` and `.h` files, compiled by `gcc -std=c11` with the entry file `code.c` and linked with `-lm`. Source names follow the same rules as `files`, and can't repeat a `files` name or the entry file's name. Sources aren't returned in the result's `files`. On the runner page, Java, C++ and C show file tabs above the editor: **+** adds a source, the active tab's name can be edited, and **×** removes it.

The result also carries `commands`: the shell commands that compiled and ran the program, one per step, with the args filled in and each step showing where its streams go: compile steps end in `2> stderr`, and the last step adds `< stdin` when there is standard input, then `> stdout 2> stderr` (e.g. `["javac Main.java -d . 2> stderr", "java -Xmx256m Main foo < stdin > stdout 2> stderr"]`). The runner page shows them in a **Commands** block at the bottom of the output.

## Runner page URL parameters

`/runner/` accepts:

| Param | Description |
| ----- | ----------- |
| `lang` | Language to select (e.g. `java`, `cpp`, `python`); ignored when it isn't one the user can pick |
| `code` | Code to put in the editor; with `lang`, the code runs on load |
| `sources` | JSON array of `{ "name", "content" }` extra source files, opened as tabs after the entry file (Java, C++ and C; same names as the `sources` field of `POST /api/run`). Malformed JSON is ignored; at most 10 are kept |
| `plain` | `1` opens the editor as a plain native textarea (screen-reader friendly), same as checking **Plain text editor** |
| `sync`, `syncOrigin` | Set by the poll app's "Open in playground" link. While the language still matches `lang`, edits are posted (`postMessage`) to the opening window at `syncOrigin` with the `sync` token, so the student's poll answer follows the playground. |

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

Playwright starts the server on port 14005 with a test JWT secret. Each test injects its own signed cookie - admin tests use `vishesh-khemani` (the default `ADMIN_USERNAMES`), student tests use `test-student` (a regular user). No running auth service or `.env` file is needed.

To run against the deployed server instead, set `BASE_URL`, `JWT_SECRET`, `TEST_ADMIN_USERNAME`, and `TEST_ADMIN_NAME` - no local server will be started:

```sh
BASE_URL=http://localhost:3005 \
JWT_SECRET=<real-secret> \
npm run test:ui
```

Use `localhost:3005` rather than the public Cloudflare URL. Going through Cloudflare can cause failures for several reasons:
- Cloudflare may add bot-protection challenges or redirects that the headless browser doesn't handle.
- Additional round-trip latency can cause async page state to not be ready when assertions run.
- Cookie domain matching is stricter over HTTPS and can silently drop injected cookies.

The deploy workflow (`serve-code.yml`) runs this automatically after starting the server, using GitHub secrets.
