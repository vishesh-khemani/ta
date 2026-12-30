# grade

Grading interface for TAs and instructors. Clones student repos from GitHub, runs tests, and supports inline code comments and scoring.

Depends on the `hw` service for course/assignment/repo metadata.

## Access

- **Admins** (`ADMIN_USERNAMES`) can grade every course.
- **Graders**: anyone on a course's hw roster with role `TA` or `Teacher` can grade that course only. To give a TA access, add them in hw (course page, "Add person") with role TA - no deploy needed. grade asks hw (`/api/grader-courses`) and caches the answer for 30s per user, so adding or removing a TA takes up to 30s to apply.
- Deleting an assignment's grading data stays admin-only.

## Setup

```sh
cp .env.example .env
# fill in env vars (see below)
npm install
npm run dev
# hw app must be running; Docker required for C++ test execution
```

## Environment variables

| Variable | Required | Default | Description |
| -------- | -------- | ------- | ----------- |
| `APP_URL` | yes | - | Public URL of this app |
| `JWT_SECRET` | yes | - | Shared JWT signing secret |
| `PORT` | no | `3007` | Port to listen on |
| `ADMIN_USERNAMES` | no | `vishesh-khemani` | Comma-separated admin GitHub usernames |
| `HW_INTERNAL_URL` | no | `http://localhost:3006` | Internal URL of the hw service |
| `GITHUB_TOKEN` | no | - | GitHub token for pushing feedback to repos |
| `REPOS_DIR` | no | `~/Documents/grade-data/repos` | Directory to clone repos into |
| `AUTH_URL` | no | `https://auth.visheshk.org` | Public URL of the auth service |
| `AUTH_INTERNAL_URL` | no | `http://localhost:3003` | Internal URL of the auth service |
| `ACCESS_LOG` | no | `~/Documents/grade-data/access.log` | Access log path |

## Scoring

Each answer file can be given a point value (the number button next to it in a student's file tree). A file's score is its points plus the sum of the points on its comments, so comments usually deduct from full marks. The total is graded out of the sum of the file points.

**Extra credit:** click the **EC** toggle next to a file's points to make it an extra-credit question. An extra-credit file starts at 0, earns points only through positive comment points (capped at its own points, never below 0), and adds to the student's total without raising the maximum - e.g. `13 / 10`. It is labelled as extra credit in the PR feedback table, the student page summary, the gradebook column header (`q5.md (5 EC)`) and the file view badge. The rule lives in `public/scoring.js`, shared by the server and the pages.

## Starter-code changes

The student page and the all-students file view mark the lines each student changed from the starter code, like the hw workspace's change gutter: a green bar for added lines, a blue bar for changed lines (hover it to see what they replaced) and a red wedge where lines were deleted, with a `+added −removed` count beside the file. The starter is the repo's first commit, which GitHub Classroom makes from the template. The line diff is `shared/client/lineDiff.js`, shared with hw.

## Test execution

`POST .../test` auto-detects the project language per repo and runs its tests:

- **Java**: any `pom.xml` in the repo marks a Maven project. Tests run via `mvn -o test` inside the shared Docker sandbox (`maven:3.9-eclipse-temurin-21`, no network, 1 GB, 5-minute timeout) on a scratch copy without `.git`, `.mvn/` or the Maven wrapper. Dependencies come from a read-only Maven cache (`M2_CACHE_DIR`, default `~/.m2/repository`), so a dependency or plugin the cache doesn't already hold fails with a clear message. Results come from the generated Surefire XML reports. The runner lives in `shared/server/tests/` and is shared with hw's student workspace.
- **C++**: any `CMakeLists.txt` marks a C++ project. `CMakeLists.txt` is used only as a detection marker — its contents are never executed by the grader. Instead:
  - Test files must be named `*_test.cpp` / `*_test.cc`; all other `.cpp`/`.cc` files under the same `CMakeLists.txt` root are compiled alongside them, except non-test files that define `main()` (standalone programs like `q1_main.cpp`), which are skipped.
  - Test files must not define `main()` — GoogleTest's `-lgtest_main` supplies it.
  - Compilation and execution happen inside a locked-down Docker container (`gcc:13`, no network, capped memory/cpu/pids, read-only root filesystem — the same sandbox `apps/code` uses), linked against a vendored copy of GoogleTest at `shared/server/tests/vendor/gtest/` (see `shared/server/tests/vendor/build-gtest.sh` to rebuild it, e.g. after bumping the `gcc:13` image).
  - Results come from GoogleTest's `--gtest_output=xml` report.

If a repo has multiple independent `pom.xml`/`CMakeLists.txt` roots (e.g. one per assignment problem), each is graded independently.

## Key routes

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET` | `/api/courses` | List courses (proxied from hw) |
| `GET` | `/api/courses/:id/assignments` | List assignments (proxied from hw) |
| `POST` | `/api/courses/:cid/assignments/:aid/clone` | Clone all student repos (streams progress, see below) |
| `GET` | `/api/courses/:cid/assignments/:aid/repos/:name/tree` | File tree for a cloned repo |
| `GET` | `/api/courses/:cid/assignments/:aid/repos/:name/file` | Get file contents: `{ content, starter? }` \| `{ binary }` \| `{ tooBig }`. `starter` is the file at the repo's first commit (`{ content }` \| `{ missing }` \| `{ binary }` \| `{ tooBig }`), left out when the clone has no history |
| `POST` | `/api/courses/:cid/assignments/:aid/repos/:name/test` | Run tests on a repo |
| `POST` | `/api/courses/:cid/assignments/:aid/tests/run` | Run tests on all cloned repos (streams progress, see below) |
| `GET/POST` | `/api/courses/:cid/assignments/:aid/repos/:name/comments` | Get or add inline comments |
| `GET` | `/api/courses/:cid/assignments/:aid/editable-files` | `{ files }`: paths of files with points. Open to any logged-in user (no points or grading data); hw's student workspace allows editing only these files |
| `GET/PUT` | `/api/courses/:cid/assignments/:aid/file-points` | Get or set a file's points. PUT body: `{ filePath, totalPoints, extraCredit? }`; `totalPoints: null` clears the file, and omitting `extraCredit` keeps the file's current flag |
| `GET` | `/api/assignments/:id/activity?user=`, `/api/assignments/:id/activity-summary` | A student's workspace edit activity, and per-student flag counts (proxied from hw, which checks the grader role) |
| `POST` | `/api/courses/:cid/assignments/:aid/feedback` | Post feedback reviews to GitHub. Body: `{ repos?: string[], includePointsTable?: boolean }` (`includePointsTable` defaults to `true`). Reviews are posted with `GITHUB_TOKEN`, so each starts with _Graded by login_ (no @, so no notification) naming the grader who posted it |

The bulk clone and test-run endpoints respond with newline-delimited JSON (`application/x-ndjson`) so the UI can show progress: `{type:"start", total}`, then for each repo `{type:"progress", index, repo}` and `{type:"result", result}`, then a final `{type:"done", results}` (or `{type:"error", error}`). Errors found before work starts (bad assignment, GitHub listing failure) are still plain JSON with a non-200 status.

## Edit activity

For assignments done in hw's workspace, the student page has an **Activity** section: active time, characters typed versus characters that reached the server, blocked pastes, a chart of typed and unexplained characters per hour (or per day for long spans, with a table view), and each flag with its time and file. The assignment page has a sortable **Flags** column. Flags are prompts to talk to the student, not verdicts; the section says what it can't see (code retyped from another screen, edits made before tracking started). See hw's README, *Academic integrity*, for how the counts and flags work.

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

Playwright starts the server on port 14007 with a test JWT secret. Admin tests use `vishesh-khemani` (the default `ADMIN_USERNAMES`), student tests use `test-student`. The hw service does not need to be running - tests only cover auth-gated page behavior.

To run against the deployed server instead, set `BASE_URL` and `JWT_SECRET` - no local server will be started:

```sh
BASE_URL=http://localhost:3007 \
JWT_SECRET=<real-secret> \
npm run test:ui
```

Use `localhost:3007` rather than the public Cloudflare URL. Going through Cloudflare can cause failures for several reasons:
- Cloudflare may add bot-protection challenges or redirects that the headless browser doesn't handle.
- Additional round-trip latency can cause async page state to not be ready when assertions run.
- Cookie domain matching is stricter over HTTPS and can silently drop injected cookies.

The deploy workflow (`serve-grade.yml`) runs this automatically after starting the server, using GitHub secrets.
