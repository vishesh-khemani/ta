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
| `GITHUB_TOKEN`      | no       | -                                | GitHub personal access token for repo operations. See [Setting up a course's GitHub org](#setting-up-a-courses-github-org) for the scopes it needs |
| `COURSES_DB`        | no       | `~/Documents/hw-data/courses.db` | SQLite database path                                              |
| `AUTH_URL`          | no       | `https://auth.visheshk.org`      | Public URL of the auth service                                    |
| `AUTH_INTERNAL_URL` | no       | `http://localhost:3003`          | Internal URL of the auth service                                  |
| `ACCESS_LOG`        | no       | `~/Documents/hw-data/access.log` | Access log path                                                   |
| `GRADE_INTERNAL_URL` | no      | `http://localhost:3007`          | Internal URL of the grade service (source of editable files)      |
| `GRADE_URL`         | no       | `https://grade.visheshk.org`     | Public URL of the grade app, linked when an assignment needs points |
| `HW_DATA_DIR`       | no       | `~/Documents/hw-data`            | Student workspaces live under `workspaces/<assignment>/<user>`    |
| `HW_MAX_TEST_RUNS`  | no       | `2`                              | Test containers allowed to run at once; extra runs queue          |
| `M2_CACHE_DIR`      | no       | `~/.m2/repository`               | Read-only Maven cache mounted into the test sandbox               |
| `CANVAS_URL`        | no       | -                                | Canvas instance, e.g. `https://canvas.example.edu`. See [Grades](#grades) |
| `CANVAS_TOKEN`      | no       | -                                | Canvas access token of a teacher in the courses. See [Grades](#grades) |

## Key routes

Most routes are admin-only. Graders (roster role `TA` or `Teacher`, case-insensitive) may also read their own courses via `GET /api/courses/:id`, `GET /api/courses/:id/assignments` (full list, including unpublished) and `GET /api/assignments/:id`.

Students only see and accept assignments in courses they belong to: they must be on the course roster (any role), or be its `solution_github_user`. `GET /api/courses` lists only those courses, and anyone else gets `403` from a course's assignment list and from accepting.

Assignment status flow: `UNPUBLISHED` → `PREVIEW` → `PUBLISHED` → `LOCKED` → `SOLUTION`. In `PREVIEW`, only the course's `solution_github_user` can see and accept the assignment, so the solution repo can be set up before students get access. Moving an assignment to `PREVIEW` or `PUBLISHED` while grade has no file points for it returns `pointsSetupUrl` (its grade page), and the admin list prompts you to assign points there, since the workspace only lets students edit files that carry points.

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET/POST` | `/api/courses` | List courses (non-admins see only their own) or create one |
| `GET` | `/api/grader-courses` | Course ids the caller may grade (all for admins; otherwise courses where their roster role is `TA` or `Teacher`). Used by grade |
| `GET/PATCH` | `/api/courses/:id` | Get or update a course |
| `POST` | `/api/courses/:id/archive` | Archive a course (admin only, see [Archiving a course](#archiving-a-course)). Returns `{ course }` with `archived_at` set |
| `POST` | `/api/courses/:id/unarchive` | Unarchive a course (admin only). Returns `{ course }` with `archived_at` cleared |
| `GET` | `/api/courses/:id/people` | List people enrolled in course |
| `POST` | `/api/courses/:id/people` | Add a person to a course by GitHub username. A student (role `Student` or none) is also invited to the course org; the response's `orgMembership` is `active`, `pending` or `skipped` (see [Org membership](#org-membership)) |
| `POST` | `/api/courses/:id/people/bulk` | Add up to 500 people: `{ people: [{ github_user, role }] }`. People already enrolled (matched case-insensitively) just get the new role; students are invited to the org. Returns `{ results }`, one per entry, each with a `status` (`added`, `updated`, `unchanged`, `invalid`, `duplicate`) and `orgMembership` |
| `GET` | `/api/courses/:id/org-policy` | Whether the course org is set up for org invites: `{ orgPolicy: { baseRepoPermission, ok } }` |
| `DELETE` | `/api/courses/:id/people/:personId` | Remove a person from a course |
| `GET` | `/api/courses/:id/assignments` | List assignments |
| `POST` | `/api/courses/:id/assignments` | Create an assignment |
| `GET/PATCH/DELETE` | `/api/assignments/:id` | Manage an assignment. `DELETE` only works while `UNPUBLISHED` or `PREVIEW` (also removes its acceptances) |
| `POST` | `/api/assignments/:id/accept` | Accept as the caller: create their repo and invite them to the org. `403` unless they're on the course roster or are its solution user |
| `POST` | `/api/assignments/:id/resend-invites` | Re-invite students who lack repo access and have no live GitHub invitation (expired invites are replaced). Students who have joined the course org are given access directly instead, and any invitation they still hold is deleted. The server also replaces expired invites automatically every 6 hours across all PUBLISHED assignments; that sweep skips students who declined or were never invited |
| `POST` | `/api/assignments/:id/lock` | Lock all student repos |
| `PUT` | `/api/assignments/:id/settings` | Admin only. `{ workspace_only?, opens_at?, closes_at?, time_limit_minutes? }`; a field left out keeps its value, `null` clears a timing field. Setting a time limit needs both window times, and the window needs a limit. When workspace-only or timed-ness changes on an open assignment, students' repo permissions are synced: `{ assignment, sync: { updated, failed } }` (see [Academic integrity](#academic-integrity)) |
| `GET` | `/api/assignments/:id/attempts` | Admin only. Timed attempts and overrides: `{ attempts, overrides }` |
| `PUT/DELETE` | `/api/assignments/:id/overrides/:githubUser` | Admin only. Set (`{ time_limit_minutes }`) or clear a student's time limit. A running attempt's end is recomputed |
| `GET` | `/api/assignments/:id/activity?user=` | A student's workspace edit activity: `{ summary, flags, context, thresholds, buckets, saves }`. Admins and the course's graders; others get 403 |
| `GET` | `/api/assignments/:id/activity-summary` | Per-student activity totals and flag counts for the whole assignment. Admins and graders |
| `POST` | `/api/assignments/:id/open-solution` | Push solution to repos |
| `GET` | `/api/courses/:id/grades` | Grades from Canvas (admin only, see [Grades](#grades)). `?refresh=true` skips the 5-minute cache |
| `GET` | `/api/courses/:id/my-grades` | The signed-in student's own grades and class aggregates (see [Students' view](#students-view)). Roster members only; admins can preview a student with `?user=<github login>` |
| `POST` | `/api/courses/:id/canvas-github-column` | Creates the *GitHub* column in the Canvas gradebook (admin only; 409 if one exists) |
| `PUT` | `/api/courses/:id/grade-settings` | `{ gpa_threshold_2, gpa_threshold_4 }`; a field left out keeps its value. The Canvas course is set with the course (`canvas_course_id` on `POST /api/courses` and `PATCH /api/courses/:id`: a Canvas course link or id, or empty to clear) |

## Archiving a course

When a course is over, **Archive** it from the admin Courses page instead of deleting it. Archiving keeps everything (roster, assignments, acceptances, grade settings) and is undone with **Unarchive**. Archived courses are listed last, in a collapsed *Archived courses* section.

- **Students** and the course's solution user lose the course: it leaves their course list, and its assignment list, accepting, workspaces and *Your grades* return `403`/`404`.
- **TAs and teachers** lose it in grade too, since `/api/grader-courses` leaves it out for them.
- **Admins** keep full access in hw and grade, where it's labeled *(archived)*.
- **GitHub** isn't touched: repos, collaborators and org members stay as they are. Lock the assignments first if you want the repos read-only. The 6-hour invite sweep skips archived courses.

## Grades

The admin **Grades** page (`/admin/courses/course/grades/?id=:id`, linked from the course list and the course page) shows every Canvas student's percentage in each assignment group, their total, and a GPA. Everything comes from Canvas; hw stores only each course's Canvas course and GPA thresholds.

- **Setup:** set `CANVAS_URL` and `CANVAS_TOKEN` (in Canvas: *Account → Settings → New Access Token*, from an account that teaches the courses) and restart hw. In production these come from the `CANVAS_URL` and `CANVAS_TOKEN` repository secrets, which the deploy writes into `.env`. Then set each course's **Canvas course** in its settings (the course list's *Edit*, or when creating it): paste a link to the course in Canvas, or its id.
- **Where the numbers come from:** hw reads the assignment groups, their weights and drop rules, the active students and their submissions, and works out each group's percentage the way Canvas's *current* grade does: ungraded and excused work is left out, and unpublished, "not graded" and "don't count toward final grade" assignments are ignored. Only grades posted to students in Canvas count, here and on the students' page; a grade that's entered but not posted is left out like an ungraded one. The **Total** is Canvas's own current score; if Canvas has none, the total is worked out from the groups (weighted when the course uses group weights, otherwise points earned over points possible). Canvas data is cached for 5 minutes; *Refresh* fetches it again.
- **GPA:** enter the percentages that earn a 2.0 and a 4.0. GPAs are linear between them, rounded to 0.1, capped at 4.0. Below the 2.0 cutoff the same slope continues, and anything under 0.7 is 0.0. GPAs update as you type; *Save* keeps the thresholds. *Download CSV* exports the table as sorted.

### Students' view

Students open **Your grades** from the home page (`/grades/?course=:id`; the link shows for courses with a Canvas course). They see their own percentage in each group, their total, their GPA and percentile, and the class's mean, median and middle 50% for each group and the total, plus the class GPA distribution with their band marked.

- **Who is who:** hw doesn't store a link between GitHub accounts and Canvas students. Each load reads a teacher-only custom column in the Canvas gradebook whose title contains "GitHub", holding each student's GitHub username (`octocat`, `@octocat` or `https://github.com/octocat`). Canvas only lets you add such a column through the API, so the admin Grades page has a **Create GitHub column in Canvas** button; fill it in from the Canvas gradebook (or import a CSV there). The admin page lists students with no username, with something that isn't one, and usernames entered for more than one student (none of whom then see grades). Each linked student has a *view* link that previews their page.
- **What students can't see:** the page is built on the server from the signed-in user's GitHub login only; a student can't name another student. It holds no other student's name, id or score: only class aggregates, and no lowest or highest score. A group's class figures (and the total's, the percentile and the GPA chart) are left out when fewer than 5 students have a grade in it. Everything students see, their own grades and the class's, counts only grades that are posted in Canvas. Canvas errors are logged, not shown to students.

## Setting up a course's GitHub org

Each course has its own GitHub organization: its template repos and every student's repo live there. Set it up once per course, before you create the course in hw.

1. **Create the org.** On GitHub, go to your profile menu → *Your organizations* → *New organization*. The Free plan is enough, since student repos are private and Free orgs allow unlimited members. Name it something students will recognize, such as `cs101-fall26`. The account that owns `GITHUB_TOKEN` must be an **owner** of the org.
2. **Restrict what members can do.** In *Settings → Member privileges* (`https://github.com/organizations/<org>/settings/member_privileges`):
   - **Base permissions: No permission.** This one is required. Students are org members, so any other value lets every student read (or write) every other student's repo. hw checks this setting and won't invite anyone to the org until it's set.
   - **Repository creation:** uncheck *Public* and *Private*, so students can't create repos in the org.
   - **Repository forking:** turn off *Allow forking of private repositories*, so students can't copy their repos out of the org.
   - **Admin repository permissions:** turn off *Allow members to change repository visibilities* and *Allow members to delete or transfer repositories*.
   - **Pages creation:** uncheck *Public* and *Private*, so students can't publish GitHub Pages sites from their repos.
   - **Team creation rules:** turn off *Allow members to create teams*.
3. **Add the assignment templates.** Create or transfer each assignment's template repo into the org, and tick *Template repository* in its *Settings → General*. hw creates student repos from templates in the course's org.
4. **Give the token access.** `GITHUB_TOKEN` needs:
   - **Classic token:** the `repo` and `admin:org` scopes, plus `workflow` if any template contains GitHub Actions workflows.
   - **Fine-grained token:** resource owner set to the org, *All repositories*. Repository permissions: Administration, Contents and Pull requests read & write (plus Workflows read & write for templates with workflows). Organization permissions: Members read & write. If the org requires approval for fine-grained tokens, approve it in *Settings → Personal access tokens → Pending requests*.

   A token without org-member rights still works for everything else: hw logs `[org]` errors and sends one repo invitation per assignment instead.
5. **Create the course in hw** with the org's name as `github_org`. Open the admin course page: if it shows a yellow warning about the base repository permission, step 2 isn't done yet, or the token can't read the org's settings.
6. **Add the roster.** Adding a student (role *Student* or none) sends them the org invitation right away. To add a whole class, open *Add many people* on the admin course page and paste GitHub usernames, one per line (a spreadsheet column with a header row works). A role after a username (`alice, TA`) overrides the default role. Problem lines are listed before you add, and the results show who was added, who was already enrolled and who was invited to the org. TAs and teachers go in the course's collaborators instead; they don't need to be org members.

To check the setup end to end, add a spare GitHub account as a student, accept the org invitation at `https://github.com/orgs/<org>/invitation`, and accept an assignment from the hw home page. No repo invitation should arrive, and the account should be able to push to its repo right away.

## Org membership

GitHub makes an outside collaborator accept an invitation for every repo, but gives an org member access to a repo as soon as they're added. So hw invites each student to the course's GitHub org once: when they're added to the roster as a student, or when they accept an assignment. After they join, accepting homework needs no invitation.

- The student home page links the pending org invitation, once for the course.
- If a student accepted homework before joining the org, the repo invitation they were sent is swapped for direct access the next time they load the home page, or on the next resend or 6-hour sweep.
- hw invites to the org only when its **base repository permission is "No permission"**. Otherwise every member could read every student's repo. See [Setting up a course's GitHub org](#setting-up-a-courses-github-org). Until then, hw keeps sending one repo invitation per assignment, and the admin course page shows a warning.
- TAs and teachers aren't invited to the org; they get repo access through course collaborators. hw never removes anyone from the org.
- Any GitHub error during the org step (for example, a token without org-admin rights) is logged with an `[org]` prefix and skipped. The roster add or accept still succeeds and falls back to the repo invitation.

## Student workspace

`/workspace/?assignment=:id` (linked as "Open workspace" from the student home page) lets a student work on their accepted assignment without leaving the browser:

- **Clone** their own repo to the server. The repo is always `${repo_prefix}-${github_username}` for the logged-in user, never taken from the URL.
- **Browse** every file, but **edit** only files that have points assigned in grade (fetched from grade's `editable-files`). The server enforces this: saving or discarding other paths returns 403, new files can't be created, and stray changes to other files are reverted before tests run or a commit is made.
- **Run tests** in the shared Docker sandbox (no network). The first run for a template warms the Maven cache by running the *template's* build on the host. Each run reports pass/fail per test plus a delta against the previous run (newly passing, newly failing, still failing).
- **Run program**: when the repo has programs, a "Run program" section lets the student pick one, give arguments (quotes keep spaces) and stdin, and see stdout, stderr and the exit code. The section appears, disappears and updates its class list as saves add or remove a `main`. The editor's file is saved first. A program is a Java class with `public static void main(String[])` under a Maven project's `src/main/java`, or a C++ source file in a CMake project that defines `int main(...)` (not a `*_test` file). The run uses the same sandbox as the tests, on a scratch copy of the workspace (stray changes to non-editable files reverted). Java compiles with `mvn -o compile` against the tests' Maven cache and runs with `java -cp target/classes`. C++ compiles with `g++ -std=c++17` like the GoogleTest runner: the program's file plus every other non-test source. Since students can only edit graded files, a C++ student adds a global `main` to one of those to run it. That doesn't break the tests or grading: the test build renames that `main` and still links the rest of the file. A `main` inside a namespace isn't a program and isn't listed. Compile errors are shown on their own, without the program's output. A run is stopped after 90 seconds or 100 KB of output, shares the `HW_MAX_TEST_RUNS` queue with tests, and isn't stored. It works read-only too (locked assignments and the admin view).
- **Commit & push** to GitHub with `GITHUB_TOKEN`, authored as the student (`<id>+<login>@users.noreply.github.com`). The commit is rebased onto newer remote commits first. **Pull** brings in commits made elsewhere, such as template updates. If either conflicts with the student's edits, the workspace is left exactly as it was and the conflicting files are listed.

- **Compare with** a commit (default: the latest, which follows new commits; or "Nothing") marks the open file's changes since it in the editor gutter as you type: green for added lines, blue for modified ones (hover to see what they replaced) and a red triangle where lines were deleted. The editor header sums it up (`+3 −1 vs last commit`), and the file tree's **M** marks files changed since the chosen commit. Admins can compare too.

- **Grader feedback** posted from grade appears in the workspace. Each review (for example the score table) is shown in the side panel, and each inline comment appears under the line it refers to in the editor. It is read back from the repo's "Feedback" PRs on GitHub, so only feedback that was actually posted shows up; GitHub's sanitized HTML is used for the markdown. Comments whose code has since changed are marked outdated.

- **Panel widths** (file tree, solution pane, feedback panel) can be dragged; a focused separator also moves with the arrow keys, double-click resets it, and widths are remembered per browser. The editor always keeps at least 280px.
- **Open in new window** (in the editor header, and on the solution pane) shows a file read-only in its own window (`/workspace/file/?assignment=:id&path=…`, plus `&source=solution` for the solution's copy). It shows the last saved version and reloads when the window regains focus.
- **Admins** (`ADMIN_USERNAMES`) can open any student's workspace via the "Workspace" link on the admin assignment page (`/workspace/?assignment=:id&user=:login`; every API route below accepts `?user=`). The admin view is read-only: admins can browse, see feedback and the solution, and run tests, but can't save, discard, pull, commit or reset. Their test runs aren't stored, so the student's "since last run" baseline doesn't move.

`LOCKED` and `SOLUTION` assignments open read-only: students can still browse and run tests. `PREVIEW` works for the solution user only. Once the solution is opened (`SOLUTION`), the open file is shown side by side with the solution repo's version of the same path (a "Show solution" toggle, remembered per browser). The server keeps one shallow, read-only clone of the solution repo per assignment and refreshes it at most every 5 minutes.

| Method | Path (under `/api/assignments/:id/workspace`) | Description |
| ------ | ---- | ----------- |
| `GET` | `` | Status: cloned, branch, `behind`, uncommitted `changes`, `editableFiles`, `writable`, latest test summary, runnable `mainClasses`, and `timed` (`{ phase, opensAt, closesAt, limitMinutes, startedAt, endsAt, remainingMs, submittedAt, submitSha }`, or `null` for an untimed assignment) |
| `POST` | `/clone` | Clone (`?reset=true` discards the workspace and clones again) |
| `POST` | `/pull` | Rebase onto the remote, keeping uncommitted edits (409 on conflict) |
| `GET` | `/tree`, `/file?path=` | File tree / file contents (`editable` flag included) |
| `PUT` | `/file?path=` | Save an editable file. Body: `{ content }` |
| `POST` | `/discard?path=` | Restore an editable file to the last commit |
| `POST` | `/tests/run` | Run tests. Returns `{ results, delta, headSha, dirty }` |
| `GET` | `/tests` | Latest run and history (last 20 runs kept) |
| `POST` | `/run` | Run a main class. Body: `{ path, args?, stdin? }`, where `path` is one of the status's `mainClasses` (`[{ path, className, language }]`, where `className` is the file's path in its project for C++; at most 20 args, 64 KB of stdin). Returns `{ stdout, stderr, exitCode, compileFailed, timedOut, className }` |
| `POST` | `/commit` | Commit editable files and push. Body: `{ message }` |
| `POST` | `/activity` | Edit counts from the editor (see [Edit activity](#edit-activity)). Body: `{ rows: [{ path, ago_ms, typed, paste, history, deleted, max_paste, changes, active_ms, blocked_pastes, blocked_chars }] }`, at most 200 rows. Ignored for admins and once a workspace stops taking saves |
| `POST` | `/start` | Start a timed attempt (once; again is a no-op) and clone. Returns `{ started, timed }` |
| `POST` | `/submit` | End a running timed attempt now: commit, push and lock it. 409 unless it's in progress |
| `GET` | `/feedback` | Posted reviews and inline comments from the Feedback PR(s): `{ reviews, comments, prUrl }`. Cached for 60 s; `?refresh=true` bypasses the cache |
| `GET` | `/commits` | The latest 50 commits, newest first: `{ commits: [{ sha, author, date, subject }] }` |
| `GET` | `/diff?base=` | Paths whose working-tree content differs from commit `base` (a full sha), untracked files included: `{ base, files }` |
| `GET` | `/base-file?base=&path=` | A file as it was at commit `base`: `{ content }`, or `{ missing \| binary \| tooBig: true }` |
| `GET` | `/solution-file?path=` | The solution repo's version of a file (`SOLUTION` only, not for the solution user). `{ missing: true }` when the solution has no such file |

## Academic integrity

These settings are on the admin assignment page under *Academic integrity*. Together they target AI-written and pasted code. None of them is proof of anything: they make copying harder and give graders something to ask about.

### Workspace only

Students normally get `push` on their repo, so they can write code anywhere (an IDE with an assistant, a chatbot) and push it. With *Workspace only* on, students get `pull` instead, and the workspace, which commits with `GITHUB_TOKEN`, is the only way to commit. The solution user and collaborators keep `push`. Changing the setting on a `PREVIEW` or `PUBLISHED` assignment updates every student's permission and replaces their pending invitations at the new level; the page shows how many were updated and how many failed (resending invites fixes those). The student home page says pushing from their own computer is turned off.

### Paste blocking

In a student's writable workspace, the editor refuses pastes and drops of text that wasn't copied inside the workspace, and says so. Text copied or cut in the workspace's editor or file viewer windows (not the solution pane) is remembered in `localStorage` (`hw-clip:<assignment>`, the last 20 copies), and pasting it back works. Pastes of 40 characters or fewer always go through.

### Edit activity

The workspace reports counts, never content, for graders: per file and minute, characters typed, pasted (from inside the workspace), undone or redone, and deleted; active time; and blocked pastes. It sends them with each save, every minute, and when the page closes. The toolbar says "Edit activity is recorded". On each save the server diffs the file against its previous content and records how many characters the save added, and how many of those the reported typing and pasting since the last save explains. That check doesn't rely on the browser: code that reaches the server without being typed shows up even if the page is tampered with.

Tables (in the workspace database): `workspace_activity` (one row per student, file and minute, counters added up), `workspace_saves` (each save's added, removed and explained characters), `workspace_unsaved_edits` (explained characters since the last save).

Flags (`server/activityFlags.mjs`):

| Flag | When |
| ---- | ---- |
| `unexplained_insert` | A save adds more than 200 characters beyond what was typed or pasted, and that's at least half of what it added |
| `blocked_paste` | A paste from outside the workspace was blocked |
| `large_paste` | More than 500 characters pasted (from inside the workspace) into one file in one minute |
| `fast_typing` | More than 900 characters typed into one file in one minute |
| `low_active_time` | Active time under 10% of the class median while adding at least half the median amount of code (needs 5 students with activity) |

grade shows these on its student page and as a *Flags* column on the assignment page.

### Timed assignments

Give an assignment a window (*Opens*, *Closes*) and a *Time limit* in minutes, and it works like an exam. Timed implies workspace only, and more: students aren't added to their repo at all until their attempt ends, so they can't read the questions on GitHub early.

- Before the student presses **Start** (twice, to confirm), the workspace shows only when it opens and how long they'll have. Every workspace route except status and `/start` returns 403.
- Start fixes the attempt's end: `min(start + limit, close)`. The toolbar counts down from the server's figure (amber at 10 minutes, red at 2), autosaves every 30 seconds and saves at 10 seconds left. Commit & push still works as a checkpoint, and **Submit now** ends the attempt early.
- At the end the workspace turns read-only. Saves are accepted for 15 more seconds so the last autosave lands. A sweep every 30 seconds commits whatever is saved ("Auto-submit at time limit"), pushes, marks the attempt submitted and gives the student `pull`. A failed push is retried (up to 20 times) and shown on the admin page.
- **Extra time**: in the admin student table, give a student their own time limit (or 1.5×/2×). The extra minutes also move their close, so a student who starts late still gets their full time. Saving an override for a running attempt recomputes its end.

Limitations: students who never start get repo access only when the assignment is locked. Granting access after an attempt is best effort; *Resend invites* fixes a miss. Browser-side checks can be defeated (devtools, extensions, retyping from another screen, forged activity reports), which is why save diffs are checked on the server and flags are only prompts for a conversation.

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
