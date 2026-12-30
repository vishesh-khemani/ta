import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { homedir } from 'os';

function expandHome(p) {
  return p.startsWith('~/') ? resolve(homedir(), p.slice(2)) : resolve(p);
}

export function makeCourseStore(dbPath) {
  const resolvedPath = expandHome(dbPath);
  mkdirSync(dirname(resolvedPath), { recursive: true });

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL'); // Litestream replicates the WAL to R2
  db.exec(`
    CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      github_org TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS course_names (
      course_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      FOREIGN KEY (course_id) REFERENCES courses(id)
    );
    CREATE TABLE IF NOT EXISTS people (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      github_user TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS course_people (
      course_id INTEGER NOT NULL,
      person_id INTEGER NOT NULL,
      role TEXT,
      PRIMARY KEY (course_id, person_id),
      FOREIGN KEY (course_id) REFERENCES courses(id),
      FOREIGN KEY (person_id) REFERENCES people(id)
    );
    CREATE TABLE IF NOT EXISTS assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL,
      template_repo TEXT,
      repo_prefix TEXT,
      status TEXT NOT NULL DEFAULT 'UNPUBLISHED',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (course_id) REFERENCES courses(id)
    );
    CREATE TABLE IF NOT EXISTS assignment_acceptances (
      assignment_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      accepted_at TEXT NOT NULL DEFAULT (datetime('now')),
      repo_url TEXT,
      pr_url TEXT,
      PRIMARY KEY (assignment_id, github_user),
      FOREIGN KEY (assignment_id) REFERENCES assignments(id)
    );
    CREATE TABLE IF NOT EXISTS course_collaborators (
      course_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      PRIMARY KEY (course_id, github_user),
      FOREIGN KEY (course_id) REFERENCES courses(id)
    );
    -- Kept out of the courses table: the Canvas-removal migration below
    -- rebuilds courses whenever it sees a canvas_course_id column there.
    CREATE TABLE IF NOT EXISTS course_grade_settings (
      course_id INTEGER PRIMARY KEY,
      canvas_course_id TEXT,
      gpa_threshold_2 REAL,
      gpa_threshold_4 REAL,
      FOREIGN KEY (course_id) REFERENCES courses(id)
    )
  `);

  db.exec(`
    -- A student's run at a timed assignment. ends_at is fixed when they start
    -- (and when an admin changes their time limit while it runs).
    CREATE TABLE IF NOT EXISTS assignment_attempts (
      assignment_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      submitted_at TEXT,
      submit_sha TEXT,
      submit_error TEXT,
      submit_tries INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (assignment_id, github_user COLLATE NOCASE),
      FOREIGN KEY (assignment_id) REFERENCES assignments(id)
    );
    -- A student's own time limit for a timed assignment (e.g. extra time).
    CREATE TABLE IF NOT EXISTS assignment_time_overrides (
      assignment_id INTEGER NOT NULL,
      github_user TEXT NOT NULL,
      time_limit_minutes INTEGER NOT NULL,
      PRIMARY KEY (assignment_id, github_user COLLATE NOCASE),
      FOREIGN KEY (assignment_id) REFERENCES assignments(id)
    );
  `);

  const assignmentCols = new Set(db.prepare(`PRAGMA table_info(assignments)`).all().map(c => c.name));
  if (!assignmentCols.has('repo_prefix')) {
    db.exec(`ALTER TABLE assignments ADD COLUMN repo_prefix TEXT`);
  }
  // Students get read-only repos and can change them only through the workspace.
  if (!assignmentCols.has('workspace_only')) {
    db.exec(`ALTER TABLE assignments ADD COLUMN workspace_only INTEGER NOT NULL DEFAULT 0`);
  }
  // A timed assignment: a window (ISO UTC) and a per-student time limit.
  for (const col of ['opens_at TEXT', 'closes_at TEXT', 'time_limit_minutes INTEGER']) {
    if (!assignmentCols.has(col.split(' ')[0])) db.exec(`ALTER TABLE assignments ADD COLUMN ${col}`);
  }

  const acceptanceCols = new Set(db.prepare(`PRAGMA table_info(assignment_acceptances)`).all().map(c => c.name));
  if (!acceptanceCols.has('repo_url')) {
    db.exec(`ALTER TABLE assignment_acceptances ADD COLUMN repo_url TEXT`);
  }
  if (!acceptanceCols.has('pr_url')) {
    db.exec(`ALTER TABLE assignment_acceptances ADD COLUMN pr_url TEXT`);
  }

  const courseCols = new Set(db.prepare(`PRAGMA table_info(courses)`).all().map(c => c.name));
  if (!courseCols.has('solution_github_user')) {
    db.exec(`ALTER TABLE courses ADD COLUMN solution_github_user TEXT`);
  }
  // NULL while the course is active; when set, students and TAs lose access.
  if (!courseCols.has('archived_at')) {
    db.exec(`ALTER TABLE courses ADD COLUMN archived_at TEXT`);
  }

  const hasPeopleGithubUser = db.prepare(`PRAGMA table_info(people)`).all().some(col => col.name === 'github_user');
  const hasCpGithubUser = db.prepare(`PRAGMA table_info(course_people)`).all().some(col => col.name === 'github_user');
  if (!hasPeopleGithubUser) {
    db.exec(`ALTER TABLE people ADD COLUMN github_user TEXT`);
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_people_github_user ON people(github_user)`);
    if (hasCpGithubUser) {
      db.exec(`UPDATE people SET github_user = (SELECT cp.github_user FROM course_people cp WHERE cp.person_id = people.id AND cp.github_user IS NOT NULL LIMIT 1)`);
      db.exec(`DROP INDEX IF EXISTS idx_course_people_github_user`);
      db.exec(`ALTER TABLE course_people DROP COLUMN github_user`);
    }
  } else if (hasCpGithubUser) {
    db.exec(`DROP INDEX IF EXISTS idx_course_people_github_user`);
    db.exec(`ALTER TABLE course_people DROP COLUMN github_user`);
  }

  // Canvas removal: people are now identified by github_user only. Drop
  // canvas_user_id/name/sis_id and enforce github_user NOT NULL. Rows with no
  // github_user (unclaimed Canvas-sourced or manually-added-but-unlinked
  // people) have no identity left once name is gone, so they're dropped too.
  const peopleColNames = db.prepare(`PRAGMA table_info(people)`).all().map(c => c.name);
  if (peopleColNames.includes('canvas_user_id') || peopleColNames.includes('name') || peopleColNames.includes('sis_id')) {
    const fkWasOn = db.pragma('foreign_keys', { simple: true });
    if (fkWasOn) db.pragma('foreign_keys = OFF');
    db.exec(`
      DELETE FROM course_people WHERE person_id IN (SELECT id FROM people WHERE github_user IS NULL);
      DELETE FROM people WHERE github_user IS NULL;
      DROP TABLE IF EXISTS people_new;
      CREATE TABLE people_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        github_user TEXT NOT NULL UNIQUE
      );
      INSERT INTO people_new (id, github_user) SELECT id, github_user FROM people;
      DROP TABLE people;
      ALTER TABLE people_new RENAME TO people;
    `);
    if (fkWasOn) db.pragma('foreign_keys = ON');
  }

  // Canvas removal: courses no longer carry a canvas_course_id.
  if (courseCols.has('canvas_course_id')) {
    const fkWasOn = db.pragma('foreign_keys', { simple: true });
    if (fkWasOn) db.pragma('foreign_keys = OFF');
    db.exec(`
      DROP TABLE IF EXISTS courses_new;
      CREATE TABLE courses_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        github_org TEXT NOT NULL UNIQUE,
        solution_github_user TEXT,
        archived_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO courses_new (id, github_org, solution_github_user, archived_at, created_at)
        SELECT id, github_org, solution_github_user, archived_at, created_at FROM courses;
      DROP TABLE courses;
      ALTER TABLE courses_new RENAME TO courses;
    `);
    if (fkWasOn) db.pragma('foreign_keys = ON');
  }

  const stmtInsert = db.prepare(
    'INSERT INTO courses (github_org, solution_github_user) VALUES (@github_org, @solution_github_user)'
  );
  // canvas_course_id lives in course_grade_settings (see its CREATE TABLE).
  const stmtGetById = db.prepare(
    'SELECT c.*, cn.name, gs.canvas_course_id FROM courses c LEFT JOIN course_names cn ON cn.course_id = c.id LEFT JOIN course_grade_settings gs ON gs.course_id = c.id WHERE c.id = ?'
  );
  const stmtList = db.prepare(
    'SELECT c.*, cn.name, gs.canvas_course_id FROM courses c LEFT JOIN course_names cn ON cn.course_id = c.id LEFT JOIN course_grade_settings gs ON gs.course_id = c.id ORDER BY c.archived_at IS NOT NULL, c.created_at DESC'
  );
  const stmtUpdate = db.prepare(
    'UPDATE courses SET solution_github_user = @solution_github_user WHERE id = @id'
  );
  const stmtSetArchived = db.prepare(
    "UPDATE courses SET archived_at = CASE WHEN @archived THEN datetime('now') ELSE NULL END WHERE id = @id"
  );
  const stmtSetName = db.prepare(
    'INSERT INTO course_names (course_id, name) VALUES (@course_id, @name) ON CONFLICT(course_id) DO UPDATE SET name = excluded.name'
  );
  const stmtDeleteName = db.prepare('DELETE FROM course_names WHERE course_id = ?');
  const stmtDeleteCoursePersonJunctions = db.prepare('DELETE FROM course_people WHERE course_id = ?');
  const stmtDeleteAssignmentAcceptancesByCourse = db.prepare(
    'DELETE FROM assignment_acceptances WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id = ?)'
  );
  const stmtDeleteAttemptsByCourse = db.prepare(
    'DELETE FROM assignment_attempts WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id = ?)'
  );
  const stmtDeleteOverridesByCourse = db.prepare(
    'DELETE FROM assignment_time_overrides WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id = ?)'
  );
  const stmtDeleteAssignmentsByCourse = db.prepare('DELETE FROM assignments WHERE course_id = ?');
  const stmtDeleteCourse = db.prepare('DELETE FROM courses WHERE id = ?');
  const stmtInsertPerson = db.prepare(
    'INSERT INTO people (github_user) VALUES (@github_user) RETURNING id'
  );
  const stmtInsertCoursePersonJunction = db.prepare(
    'INSERT INTO course_people (course_id, person_id, role) VALUES (@course_id, @person_id, @role) ON CONFLICT(course_id, person_id) DO UPDATE SET role = excluded.role'
  );
  const stmtGetCoursePeople = db.prepare(
    'SELECT p.*, cp.role FROM people p JOIN course_people cp ON cp.person_id = p.id WHERE cp.course_id = ? ORDER BY p.github_user'
  );
  // Archived courses are left out: their roster no longer grants access.
  const stmtListCourseRolesForUser = db.prepare(
    'SELECT cp.course_id, cp.role FROM course_people cp JOIN people p ON p.id = cp.person_id JOIN courses c ON c.id = cp.course_id WHERE p.github_user = ? COLLATE NOCASE AND c.archived_at IS NULL ORDER BY cp.course_id'
  );
  const stmtDeleteCoursePersonJunction = db.prepare(
    'DELETE FROM course_people WHERE course_id = ? AND person_id = ?'
  );
  const stmtGetPersonInCourse = db.prepare(
    'SELECT p.*, cp.role FROM people p JOIN course_people cp ON cp.person_id = p.id WHERE cp.course_id = ? AND p.id = ?'
  );
  const stmtAllCoursePeopleCounts = db.prepare(
    'SELECT course_id, role, COUNT(*) as count FROM course_people GROUP BY course_id, role'
  );
  const stmtCoursePeopleCounts = db.prepare(
    'SELECT role, COUNT(*) as count FROM course_people WHERE course_id = ? GROUP BY role'
  );
  const stmtGetCourseCollaborators = db.prepare(
    'SELECT github_user FROM course_collaborators WHERE course_id = ? ORDER BY github_user'
  );
  const stmtAllCourseCollaborators = db.prepare(
    'SELECT course_id, github_user FROM course_collaborators ORDER BY course_id, github_user'
  );
  const stmtDeleteCourseCollaborators = db.prepare(
    'DELETE FROM course_collaborators WHERE course_id = ?'
  );
  const stmtInsertCourseCollaborator = db.prepare(
    'INSERT INTO course_collaborators (course_id, github_user) VALUES (?, ?)'
  );
  const setCourseCollaboratorsTx = db.transaction(({ course_id, github_users }) => {
    stmtDeleteCourseCollaborators.run(course_id);
    for (const github_user of github_users) {
      stmtInsertCourseCollaborator.run(course_id, github_user);
    }
  });
  const stmtGetGradeSettings = db.prepare(
    'SELECT canvas_course_id, gpa_threshold_2, gpa_threshold_4 FROM course_grade_settings WHERE course_id = ?'
  );
  // The Canvas course is set with the course's settings and the thresholds
  // on the Grades page, so each write leaves the other columns alone.
  const stmtSetCanvasCourseId = db.prepare(`
    INSERT INTO course_grade_settings (course_id, canvas_course_id) VALUES (@course_id, @canvas_course_id)
    ON CONFLICT(course_id) DO UPDATE SET canvas_course_id = excluded.canvas_course_id
  `);
  const stmtSetGpaThresholds = db.prepare(`
    INSERT INTO course_grade_settings (course_id, gpa_threshold_2, gpa_threshold_4)
    VALUES (@course_id, @gpa_threshold_2, @gpa_threshold_4)
    ON CONFLICT(course_id) DO UPDATE SET
      gpa_threshold_2 = excluded.gpa_threshold_2,
      gpa_threshold_4 = excluded.gpa_threshold_4
  `);
  const stmtDeleteGradeSettings = db.prepare('DELETE FROM course_grade_settings WHERE course_id = ?');
  const deleteCourseTx = db.transaction((course_id) => {
    stmtDeleteGradeSettings.run(course_id);
    stmtDeleteAttemptsByCourse.run(course_id);
    stmtDeleteOverridesByCourse.run(course_id);
    stmtDeleteAssignmentAcceptancesByCourse.run(course_id);
    stmtDeleteAssignmentsByCourse.run(course_id);
    stmtDeleteCourseCollaborators.run(course_id);
    stmtDeleteCoursePersonJunctions.run(course_id);
    stmtDeleteName.run(course_id);
    const result = stmtDeleteCourse.run(course_id);
    if (result.changes === 0) {
      const e = new Error('course not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
  });

  function createCourse({ github_org, solution_github_user = null }) {
    try {
      const result = stmtInsert.run({ github_org, solution_github_user });
      return stmtGetById.get(result.lastInsertRowid);
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        const e = new Error('github_org already exists');
        e.code = 'DUPLICATE';
        throw e;
      }
      throw err;
    }
  }

  function listCourses() {
    const courses = stmtList.all();
    const countRows = stmtAllCoursePeopleCounts.all();
    const byId = {};
    for (const { course_id, role, count } of countRows) {
      if (!byId[course_id]) byId[course_id] = {};
      byId[course_id][role ?? 'none'] = count;
    }
    const collabRows = stmtAllCourseCollaborators.all();
    const collabById = {};
    for (const { course_id, github_user } of collabRows) {
      if (!collabById[course_id]) collabById[course_id] = [];
      collabById[course_id].push(github_user);
    }
    return courses.map(c => ({ ...c, people_by_role: byId[c.id] ?? {}, collaborators: collabById[c.id] ?? [] }));
  }

  function updateCourse({ id, solution_github_user = null }) {
    const result = stmtUpdate.run({ id, solution_github_user: solution_github_user ?? null });
    if (result.changes === 0) {
      const e = new Error('course not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    return stmtGetById.get(id);
  }

  function deleteCourse(id) {
    deleteCourseTx(id);
  }

  function setCourseArchived({ id, archived }) {
    const result = stmtSetArchived.run({ id, archived: archived ? 1 : 0 });
    if (result.changes === 0) {
      const e = new Error('course not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    return stmtGetById.get(id);
  }

  function getCourse(id) {
    const course = stmtGetById.get(id);
    if (!course) return null;
    const countRows = stmtCoursePeopleCounts.all(id);
    const people_by_role = {};
    for (const { role, count } of countRows) {
      people_by_role[role ?? 'none'] = count;
    }
    const collaborators = stmtGetCourseCollaborators.all(id).map(r => r.github_user);
    return { ...course, people_by_role, collaborators };
  }

  function setCourseCollaborators({ course_id, github_users }) {
    setCourseCollaboratorsTx({ course_id, github_users });
  }

  function getGradeSettings(course_id) {
    return stmtGetGradeSettings.get(course_id)
      ?? { canvas_course_id: null, gpa_threshold_2: null, gpa_threshold_4: null };
  }

  function setCanvasCourseId({ course_id, canvas_course_id = null }) {
    stmtSetCanvasCourseId.run({ course_id, canvas_course_id });
  }

  function setGpaThresholds({ course_id, gpa_threshold_2 = null, gpa_threshold_4 = null }) {
    stmtSetGpaThresholds.run({ course_id, gpa_threshold_2, gpa_threshold_4 });
    return getGradeSettings(course_id);
  }

  function deleteCourseName(course_id) {
    stmtDeleteName.run(course_id);
  }

  function getCoursePeople(course_id) {
    return stmtGetCoursePeople.all(course_id);
  }

  function listCourseRolesForUser(github_user) {
    return stmtListCourseRolesForUser.all(github_user);
  }

  function addCoursePerson({ course_id, github_user, role }) {
    // A person can belong to multiple courses. If github_user already identifies
    // an existing person (e.g. added in another course), reuse that person rather
    // than inserting a second row, which would violate the UNIQUE constraint.
    const existingPerson = stmtGetPersonByGithubUser.get(github_user);
    const person_id = existingPerson
      ? existingPerson.id
      : stmtInsertPerson.get({ github_user }).id;
    stmtInsertCoursePersonJunction.run({ course_id, person_id, role: role ?? null });
    return stmtGetPersonInCourse.get(course_id, person_id);
  }

  function removeCoursePerson({ course_id, person_id }) {
    const existing = stmtGetPersonInCourse.get(course_id, person_id);
    if (!existing) {
      const e = new Error('person not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    stmtDeleteCoursePersonJunction.run(course_id, person_id);
  }

  function setCourseName({ course_id, name }) {
    const course = stmtGetById.get(course_id);
    if (!course) {
      const e = new Error('course not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    stmtSetName.run({ course_id, name });
    return stmtGetById.get(course_id);
  }

  const stmtInsertAssignment = db.prepare(
    'INSERT INTO assignments (course_id, template_repo, repo_prefix) VALUES (@course_id, @template_repo, @repo_prefix)'
  );
  const stmtGetAssignmentById = db.prepare('SELECT * FROM assignments WHERE id = ?');
  const stmtListAssignments = db.prepare('SELECT * FROM assignments WHERE course_id = ? ORDER BY created_at DESC');
  const stmtUpdateAssignment = db.prepare(
    'UPDATE assignments SET template_repo = @template_repo, repo_prefix = @repo_prefix, status = @status WHERE id = @id'
  );
  const stmtGetAssignmentWithCourse = db.prepare(`
    SELECT a.*, c.github_org, c.solution_github_user, c.archived_at, c.id AS course_id_check
    FROM assignments a
    JOIN courses c ON c.id = a.course_id
    WHERE a.id = ?
  `);

  function createAssignment({ course_id, template_repo = null, repo_prefix = null }) {
    const result = stmtInsertAssignment.run({ course_id, template_repo, repo_prefix });
    return stmtGetAssignmentById.get(result.lastInsertRowid);
  }

  function getAssignment(id) {
    return stmtGetAssignmentById.get(id) ?? null;
  }

  function listAssignments(course_id) {
    return stmtListAssignments.all(course_id);
  }

  function updateAssignment({ id, template_repo, repo_prefix, status }) {
    const existing = stmtGetAssignmentById.get(id);
    if (!existing) {
      const e = new Error('assignment not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    stmtUpdateAssignment.run({
      id,
      template_repo: template_repo ?? existing.template_repo,
      repo_prefix: repo_prefix ?? existing.repo_prefix,
      status: status ?? existing.status,
    });
    return stmtGetAssignmentById.get(id);
  }

  const SETTING_COLUMNS = ['workspace_only', 'opens_at', 'closes_at', 'time_limit_minutes'];

  // Sets the given settings (any of SETTING_COLUMNS); the rest keep their values.
  function updateAssignmentSettings(id, settings) {
    const cols = SETTING_COLUMNS.filter(c => c in settings);
    if (!stmtGetAssignmentById.get(id)) {
      const e = new Error('assignment not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    if (cols.length > 0) {
      const values = Object.fromEntries(cols.map(c => [c, c === 'workspace_only' ? (settings[c] ? 1 : 0) : settings[c]]));
      db.prepare(`UPDATE assignments SET ${cols.map(c => `${c} = @${c}`).join(', ')} WHERE id = @id`).run({ ...values, id });
    }
    return stmtGetAssignmentById.get(id);
  }

  const stmtGetAttempt = db.prepare('SELECT * FROM assignment_attempts WHERE assignment_id = ? AND github_user = ? COLLATE NOCASE');
  const stmtStartAttempt = db.prepare(`
    INSERT OR IGNORE INTO assignment_attempts (assignment_id, github_user, started_at, ends_at) VALUES (?, ?, ?, ?)
  `);
  const stmtSetAttemptEnd = db.prepare(`
    UPDATE assignment_attempts SET ends_at = ? WHERE assignment_id = ? AND github_user = ? COLLATE NOCASE AND submitted_at IS NULL
  `);
  const stmtSubmitAttempt = db.prepare(`
    UPDATE assignment_attempts SET submitted_at = ?, submit_sha = ?, submit_error = NULL
    WHERE assignment_id = ? AND github_user = ? COLLATE NOCASE AND submitted_at IS NULL
  `);
  const stmtFailAttempt = db.prepare(`
    UPDATE assignment_attempts SET submit_error = ?, submit_tries = submit_tries + 1
    WHERE assignment_id = ? AND github_user = ? COLLATE NOCASE
  `);
  const stmtListAttempts = db.prepare('SELECT * FROM assignment_attempts WHERE assignment_id = ? ORDER BY github_user');
  const stmtDueAttempts = db.prepare(`
    SELECT * FROM assignment_attempts WHERE submitted_at IS NULL AND ends_at <= ? AND submit_tries < ? ORDER BY ends_at
  `);
  const stmtGetOverride = db.prepare('SELECT * FROM assignment_time_overrides WHERE assignment_id = ? AND github_user = ? COLLATE NOCASE');
  const stmtSetOverride = db.prepare(`
    INSERT INTO assignment_time_overrides (assignment_id, github_user, time_limit_minutes) VALUES (?, ?, ?)
    ON CONFLICT (assignment_id, github_user) DO UPDATE SET time_limit_minutes = excluded.time_limit_minutes
  `);
  const stmtDeleteOverride = db.prepare('DELETE FROM assignment_time_overrides WHERE assignment_id = ? AND github_user = ? COLLATE NOCASE');
  const stmtListOverrides = db.prepare('SELECT * FROM assignment_time_overrides WHERE assignment_id = ? ORDER BY github_user');

  function getAttempt({ assignment_id, github_user }) {
    return stmtGetAttempt.get(assignment_id, github_user) ?? null;
  }

  // Starts an attempt unless one exists; returns the attempt either way.
  function startAttempt({ assignment_id, github_user, started_at, ends_at }) {
    stmtStartAttempt.run(assignment_id, github_user, started_at, ends_at);
    return getAttempt({ assignment_id, github_user });
  }

  function setAttemptEndsAt({ assignment_id, github_user, ends_at }) {
    stmtSetAttemptEnd.run(ends_at, assignment_id, github_user);
    return getAttempt({ assignment_id, github_user });
  }

  function submitAttempt({ assignment_id, github_user, submitted_at, submit_sha }) {
    return stmtSubmitAttempt.run(submitted_at, submit_sha, assignment_id, github_user).changes > 0;
  }

  function failAttemptSubmit({ assignment_id, github_user, error }) {
    stmtFailAttempt.run(error, assignment_id, github_user);
  }

  function listAttempts(assignment_id) {
    return stmtListAttempts.all(assignment_id);
  }

  // Unsubmitted attempts that ended at or before `before` (ISO), giving up
  // after maxTries failed submits.
  function listDueAttempts({ before, maxTries }) {
    return stmtDueAttempts.all(before, maxTries);
  }

  function getTimeOverride({ assignment_id, github_user }) {
    return stmtGetOverride.get(assignment_id, github_user) ?? null;
  }

  function setTimeOverride({ assignment_id, github_user, time_limit_minutes }) {
    stmtSetOverride.run(assignment_id, github_user, time_limit_minutes);
    return getTimeOverride({ assignment_id, github_user });
  }

  function deleteTimeOverride({ assignment_id, github_user }) {
    stmtDeleteOverride.run(assignment_id, github_user);
  }

  function listTimeOverrides(assignment_id) {
    return stmtListOverrides.all(assignment_id);
  }

  const stmtDeleteAssignment = db.prepare('DELETE FROM assignments WHERE id = ?');
  const stmtDeleteAssignmentAcceptances = db.prepare('DELETE FROM assignment_acceptances WHERE assignment_id = ?');
  // Acceptances reference the assignment, so they must go first or the
  // foreign key check rejects the delete.
  const stmtDeleteAssignmentAttempts = db.prepare('DELETE FROM assignment_attempts WHERE assignment_id = ?');
  const stmtDeleteAssignmentOverrides = db.prepare('DELETE FROM assignment_time_overrides WHERE assignment_id = ?');
  const deleteAssignmentTx = db.transaction((id) => {
    stmtDeleteAssignmentAttempts.run(id);
    stmtDeleteAssignmentOverrides.run(id);
    stmtDeleteAssignmentAcceptances.run(id);
    return stmtDeleteAssignment.run(id);
  });
  const stmtGetAssignmentPeople = db.prepare(`
    SELECT p.id, p.github_user, cp.role,
      CASE WHEN aa.github_user IS NOT NULL THEN 1 ELSE 0 END AS accepted,
      aa.accepted_at, aa.repo_url, aa.pr_url
    FROM people p
    JOIN course_people cp ON cp.person_id = p.id
    JOIN assignments a ON a.course_id = cp.course_id
    LEFT JOIN assignment_acceptances aa ON aa.assignment_id = a.id AND aa.github_user = p.github_user
    WHERE a.id = ?
    ORDER BY p.github_user
  `);
  const stmtListStudentAssignments = db.prepare(`
    SELECT a.*,
      CASE WHEN aa.github_user IS NOT NULL THEN 1 ELSE 0 END AS accepted,
      aa.repo_url, aa.pr_url
    FROM assignments a
    JOIN courses c ON c.id = a.course_id
    LEFT JOIN assignment_acceptances aa ON aa.assignment_id = a.id AND aa.github_user = @github_user
    WHERE a.course_id = @course_id
      AND (a.status NOT IN ('UNPUBLISHED', 'PREVIEW')
        OR (a.status = 'PREVIEW' AND c.solution_github_user = @github_user COLLATE NOCASE))
    ORDER BY a.created_at DESC
  `);
  const stmtAcceptAssignment = db.prepare(
    'INSERT OR IGNORE INTO assignment_acceptances (assignment_id, github_user) VALUES (?, ?)'
  );
  const stmtDeleteAcceptance = db.prepare(
    'DELETE FROM assignment_acceptances WHERE assignment_id = ? AND github_user = ?'
  );
  const stmtGetAcceptance = db.prepare(
    'SELECT * FROM assignment_acceptances WHERE assignment_id = ? AND github_user = ?'
  );
  const stmtSetAcceptanceUrls = db.prepare(
    'UPDATE assignment_acceptances SET repo_url = ?, pr_url = ? WHERE assignment_id = ? AND github_user = ?'
  );
  const stmtGetPersonByGithubUser = db.prepare(
    'SELECT * FROM people WHERE github_user = ?'
  );

  function getAssignmentPeople(assignment_id) {
    return stmtGetAssignmentPeople.all(assignment_id)
      .map(r => ({ ...r, accepted: r.accepted === 1 }));
  }

  function deleteAssignment(id) {
    const result = deleteAssignmentTx(id);
    if (result.changes === 0) {
      const e = new Error('assignment not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
  }

  function listStudentAssignments(course_id, github_user) {
    return stmtListStudentAssignments.all({ github_user, course_id })
      .map(a => ({ ...a, accepted: a.accepted === 1 }));
  }

  function acceptAssignment({ assignment_id, github_user }) {
    stmtAcceptAssignment.run(assignment_id, github_user);
  }

  function deleteAcceptance({ assignment_id, github_user }) {
    stmtDeleteAcceptance.run(assignment_id, github_user);
  }

  function getAcceptance({ assignment_id, github_user }) {
    return stmtGetAcceptance.get(assignment_id, github_user) ?? null;
  }

  function setAcceptanceUrls({ assignment_id, github_user, repo_url, pr_url }) {
    stmtSetAcceptanceUrls.run(repo_url, pr_url, assignment_id, github_user);
  }

  function getAssignmentWithCourse(assignment_id) {
    return stmtGetAssignmentWithCourse.get(assignment_id) ?? null;
  }

  function getPersonByGithubUser(github_user) {
    return stmtGetPersonByGithubUser.get(github_user) ?? null;
  }

  const stmtPurgeOrphanedPeople = db.prepare(
    'DELETE FROM people WHERE id NOT IN (SELECT person_id FROM course_people)'
  );

  function purgeOrphanedPeople() {
    return stmtPurgeOrphanedPeople.run().changes;
  }

  return { getCourse, createCourse, listCourses, updateCourse, deleteCourse, setCourseArchived, setCourseName, deleteCourseName, getCoursePeople, listCourseRolesForUser, addCoursePerson, removeCoursePerson, purgeOrphanedPeople, createAssignment, getAssignment, listAssignments, updateAssignment, updateAssignmentSettings, deleteAssignment, getAssignmentPeople, listStudentAssignments, acceptAssignment, deleteAcceptance, getAcceptance, setAcceptanceUrls, getAssignmentWithCourse, getPersonByGithubUser, setCourseCollaborators, getGradeSettings, setCanvasCourseId, setGpaThresholds, getAttempt, startAttempt, setAttemptEndsAt, submitAttempt, failAttemptSubmit, listAttempts, listDueAttempts, getTimeOverride, setTimeOverride, deleteTimeOverride, listTimeOverrides };
}
