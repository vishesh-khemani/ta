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
  db.exec(`
    CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      github_org TEXT NOT NULL UNIQUE,
      canvas_course_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS course_names (
      course_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      FOREIGN KEY (course_id) REFERENCES courses(id)
    );
    CREATE TABLE IF NOT EXISTS people (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canvas_user_id TEXT NOT NULL UNIQUE,
      name TEXT,
      sis_id TEXT,
      github_user TEXT UNIQUE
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
    )
  `);

  const assignmentCols = new Set(db.prepare(`PRAGMA table_info(assignments)`).all().map(c => c.name));
  if (!assignmentCols.has('repo_prefix')) {
    db.exec(`ALTER TABLE assignments ADD COLUMN repo_prefix TEXT`);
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

  // Make canvas_user_id nullable: manually-added people have no Canvas ID.
  // SQLite requires table recreation to drop NOT NULL from an existing column.
  const canvasCol = db.prepare(`PRAGMA table_info(people)`).all().find(c => c.name === 'canvas_user_id');
  if (canvasCol && canvasCol.notnull === 1) {
    const fkWasOn = db.pragma('foreign_keys', { simple: true });
    if (fkWasOn) db.pragma('foreign_keys = OFF');
    db.exec(`
      DROP TABLE IF EXISTS people_new;
      CREATE TABLE people_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canvas_user_id TEXT UNIQUE,
        name TEXT,
        sis_id TEXT,
        github_user TEXT UNIQUE
      );
      INSERT INTO people_new SELECT id, canvas_user_id, name, sis_id, github_user FROM people;
      DROP TABLE people;
      ALTER TABLE people_new RENAME TO people;
      UPDATE people SET canvas_user_id = NULL WHERE canvas_user_id LIKE 'manual-%';
    `);
    if (fkWasOn) db.pragma('foreign_keys = ON');
  }

  const stmtInsert = db.prepare(
    'INSERT INTO courses (github_org, canvas_course_id, solution_github_user) VALUES (@github_org, @canvas_course_id, @solution_github_user)'
  );
  const stmtGetById = db.prepare(
    'SELECT c.*, cn.name FROM courses c LEFT JOIN course_names cn ON cn.course_id = c.id WHERE c.id = ?'
  );
  const stmtList = db.prepare(
    'SELECT c.*, cn.name FROM courses c LEFT JOIN course_names cn ON cn.course_id = c.id ORDER BY c.created_at DESC'
  );
  const stmtUpdate = db.prepare(
    'UPDATE courses SET canvas_course_id = @canvas_course_id, solution_github_user = @solution_github_user WHERE id = @id'
  );
  const stmtSetName = db.prepare(
    'INSERT INTO course_names (course_id, name) VALUES (@course_id, @name) ON CONFLICT(course_id) DO UPDATE SET name = excluded.name'
  );
  const stmtDeleteName = db.prepare('DELETE FROM course_names WHERE course_id = ?');
  const stmtDeleteCoursePersonJunctions = db.prepare('DELETE FROM course_people WHERE course_id = ?');
  const stmtDeleteAssignmentAcceptancesByCourse = db.prepare(
    'DELETE FROM assignment_acceptances WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id = ?)'
  );
  const stmtDeleteAssignmentsByCourse = db.prepare('DELETE FROM assignments WHERE course_id = ?');
  const stmtDeleteCourse = db.prepare('DELETE FROM courses WHERE id = ?');
  const stmtUpsertPerson = db.prepare(
    'INSERT INTO people (canvas_user_id, name, sis_id) VALUES (@canvas_user_id, @name, @sis_id) ON CONFLICT(canvas_user_id) DO UPDATE SET name = excluded.name, sis_id = excluded.sis_id RETURNING id'
  );
  const stmtInsertCoursePersonJunction = db.prepare(
    'INSERT INTO course_people (course_id, person_id, role) VALUES (@course_id, @person_id, @role) ON CONFLICT(course_id, person_id) DO UPDATE SET role = excluded.role'
  );
  const stmtGetCoursePeople = db.prepare(
    'SELECT p.*, cp.role FROM people p JOIN course_people cp ON cp.person_id = p.id WHERE cp.course_id = ? ORDER BY p.name'
  );
  const stmtGetCoursePersonSnapshot = db.prepare(
    'SELECT cp.person_id, cp.role, p.canvas_user_id, p.name, p.sis_id FROM course_people cp JOIN people p ON p.id = cp.person_id WHERE cp.course_id = ? AND p.canvas_user_id IS NOT NULL'
  );
  const stmtMarkPersonLurker = db.prepare(
    "UPDATE course_people SET role = 'Lurker' WHERE course_id = ? AND person_id = ?"
  );
  const stmtInsertManualPerson = db.prepare(
    'INSERT INTO people (name, sis_id, github_user) VALUES (@name, @sis_id, @github_user) RETURNING id'
  );
  const stmtUpdatePersonGithubUser = db.prepare(
    'UPDATE people SET github_user = @github_user WHERE id = @id'
  );
  const stmtDeleteCoursePersonJunction = db.prepare(
    'DELETE FROM course_people WHERE course_id = ? AND person_id = ?'
  );
  const stmtGetPersonInCourse = db.prepare(
    'SELECT p.*, cp.role FROM people p JOIN course_people cp ON cp.person_id = p.id WHERE cp.course_id = ? AND p.id = ?'
  );
  const stmtGetClaim = db.prepare(`
    SELECT p.github_user, cp.course_id, p.name, p.canvas_user_id,
           cn.name AS course_name, c.github_org
    FROM course_people cp
    JOIN people p ON p.id = cp.person_id
    JOIN courses c ON c.id = cp.course_id
    LEFT JOIN course_names cn ON cn.course_id = cp.course_id
    WHERE p.github_user = ?
    LIMIT 1
  `);
  const stmtGetUnclaimedStudents = db.prepare(`
    SELECT p.id, p.canvas_user_id, p.name
    FROM people p
    JOIN course_people cp ON cp.person_id = p.id
    WHERE cp.course_id = ?
      AND p.github_user IS NULL
    ORDER BY p.name
  `);
  const stmtSetClaim = db.prepare(`
    UPDATE people
    SET github_user = ?
    WHERE canvas_user_id = ?
      AND github_user IS NULL
      AND id IN (SELECT person_id FROM course_people WHERE course_id = ?)
  `);
  const stmtUnsetClaim = db.prepare(`
    UPDATE people
    SET github_user = NULL
    WHERE canvas_user_id = ?
      AND id IN (SELECT person_id FROM course_people WHERE course_id = ?)
  `);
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
  const deleteCourseTx = db.transaction((course_id) => {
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
  const setCoursePeopleTx = db.transaction(({ course_id, people }) => {
    stmtDeleteCoursePersonJunctions.run(course_id);
    for (const p of people) {
      const { id: person_id } = stmtUpsertPerson.get({ canvas_user_id: String(p.id), name: p.name ?? null, sis_id: p.sis_user_id ?? null });
      const role = p.enrollments?.[0]?.type ?? null;
      stmtInsertCoursePersonJunction.run({ course_id, person_id, role });
    }
  });

  const syncCourseCanvasTx = db.transaction(({ course_id, name, people }) => {
    stmtSetName.run({ course_id, name });
    stmtDeleteCoursePersonJunctions.run(course_id);
    for (const p of people) {
      const { id: person_id } = stmtUpsertPerson.get({ canvas_user_id: String(p.id), name: p.name ?? null, sis_id: p.sis_user_id ?? null });
      const role = p.enrollments?.[0]?.type ?? null;
      stmtInsertCoursePersonJunction.run({ course_id, person_id, role });
    }
  });

  const clearCourseCanvasTx = db.transaction((course_id) => {
    stmtDeleteName.run(course_id);
    stmtDeleteCoursePersonJunctions.run(course_id);
  });

  const refreshCoursePeopleTx = db.transaction(({ course_id, people }) => {
    const existingRows = stmtGetCoursePersonSnapshot.all(course_id);
    const existingByCanvasId = new Map(existingRows.map(r => [r.canvas_user_id, r]));
    const incomingCanvasIds = new Set(people.map(p => String(p.id)));
    const added = [], updated = [], removed = [];
    for (const p of people) {
      const canvasId = String(p.id);
      const newRole = p.enrollments?.[0]?.type ?? null;
      const { id: person_id } = stmtUpsertPerson.get({ canvas_user_id: canvasId, name: p.name ?? null, sis_id: p.sis_user_id ?? null });
      stmtInsertCoursePersonJunction.run({ course_id, person_id, role: newRole });
      const existing = existingByCanvasId.get(canvasId);
      if (!existing) {
        added.push({ canvas_user_id: canvasId, name: p.name ?? null });
      } else if (existing.name !== (p.name ?? null) || existing.sis_id !== (p.sis_user_id ?? null) || existing.role !== newRole) {
        updated.push({ canvas_user_id: canvasId, name: p.name ?? null });
      }
    }
    for (const [canvas_user_id, existing] of existingByCanvasId) {
      if (!incomingCanvasIds.has(canvas_user_id) && existing.role !== 'Lurker') {
        stmtMarkPersonLurker.run(course_id, existing.person_id);
        removed.push({ canvas_user_id, name: existing.name });
      }
    }
    return { added, updated, removed };
  });

  function createCourse({ github_org, canvas_course_id = null, solution_github_user = null }) {
    try {
      const result = stmtInsert.run({ github_org, canvas_course_id, solution_github_user });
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

  function updateCourse({ id, canvas_course_id, solution_github_user = null }) {
    const result = stmtUpdate.run({ id, canvas_course_id: canvas_course_id ?? null, solution_github_user: solution_github_user ?? null });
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

  function deleteCourseName(course_id) {
    stmtDeleteName.run(course_id);
  }

  function deleteCoursePeople(course_id) {
    stmtDeleteCoursePersonJunctions.run(course_id);
  }

  function setCoursePeople({ course_id, people }) {
    setCoursePeopleTx({ course_id, people });
  }

  function getCoursePeople(course_id) {
    return stmtGetCoursePeople.all(course_id);
  }

  function syncCourseCanvas({ course_id, name, people }) {
    syncCourseCanvasTx({ course_id, name, people });
  }

  function clearCourseCanvas(course_id) {
    clearCourseCanvasTx(course_id);
  }

  function refreshCoursePeople({ course_id, people }) {
    return refreshCoursePeopleTx({ course_id, people });
  }

  function addCoursePerson({ course_id, name, github_user, role }) {
    // A person can belong to multiple courses. If github_user already identifies
    // an existing person (e.g. added or synced in another course), reuse that
    // person rather than inserting a second row with the same github_user, which
    // would violate the UNIQUE constraint on people.github_user.
    const existingPerson = github_user ? stmtGetPersonByGithubUser.get(github_user) : null;
    const person_id = existingPerson
      ? existingPerson.id
      : stmtInsertManualPerson.get({ name: name ?? null, sis_id: null, github_user: github_user ?? null }).id;
    stmtInsertCoursePersonJunction.run({ course_id, person_id, role: role ?? null });
    return stmtGetPersonInCourse.get(course_id, person_id);
  }

  function updateCoursePerson({ course_id, person_id, github_user }) {
    const existing = stmtGetPersonInCourse.get(course_id, person_id);
    if (!existing) {
      const e = new Error('person not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    try {
      stmtUpdatePersonGithubUser.run({ id: person_id, github_user: github_user ?? null });
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        const e = new Error('github_user already in use by another person');
        e.code = 'DUPLICATE_GITHUB_USER';
        throw e;
      }
      throw err;
    }
    return stmtGetPersonInCourse.get(course_id, person_id);
  }

  function removeCoursePerson({ course_id, person_id }) {
    const existing = stmtGetPersonInCourse.get(course_id, person_id);
    if (!existing) {
      const e = new Error('person not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    if (existing.role !== 'Lurker') {
      const e = new Error('only Lurkers can be deleted');
      e.code = 'FORBIDDEN';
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
    SELECT a.*, c.github_org, c.solution_github_user, c.id AS course_id_check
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

  const stmtDeleteAssignment = db.prepare('DELETE FROM assignments WHERE id = ?');
  const stmtGetAssignmentPeople = db.prepare(`
    SELECT p.id, p.name, p.canvas_user_id, p.github_user, cp.role,
      CASE WHEN aa.github_user IS NOT NULL THEN 1 ELSE 0 END AS accepted,
      aa.accepted_at, aa.repo_url, aa.pr_url
    FROM people p
    JOIN course_people cp ON cp.person_id = p.id
    JOIN assignments a ON a.course_id = cp.course_id
    LEFT JOIN assignment_acceptances aa ON aa.assignment_id = a.id AND aa.github_user = p.github_user
    WHERE a.id = ?
    ORDER BY p.name
  `);
  const stmtListStudentAssignments = db.prepare(`
    SELECT a.*,
      CASE WHEN aa.github_user IS NOT NULL THEN 1 ELSE 0 END AS accepted,
      aa.repo_url, aa.pr_url
    FROM assignments a
    LEFT JOIN assignment_acceptances aa ON aa.assignment_id = a.id AND aa.github_user = ?
    WHERE a.course_id = ? AND a.status != 'UNPUBLISHED'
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
    const result = stmtDeleteAssignment.run(id);
    if (result.changes === 0) {
      const e = new Error('assignment not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
  }

  function getClaim(github_username) {
    return stmtGetClaim.get(github_username) ?? null;
  }

  function getUnclaimedStudents(course_id) {
    return stmtGetUnclaimedStudents.all(course_id);
  }

  function setClaim({ course_id, canvas_user_id, github_username }) {
    try {
      const result = stmtSetClaim.run(github_username, canvas_user_id, course_id);
      if (result.changes === 0) {
        const e = new Error('slot taken or not found');
        e.code = 'SLOT_TAKEN';
        throw e;
      }
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        const e = new Error('already claimed');
        e.code = 'ALREADY_CLAIMED';
        throw e;
      }
      throw err;
    }
  }

  function listStudentAssignments(course_id, github_user) {
    return stmtListStudentAssignments.all(github_user, course_id)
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

  function unsetClaim({ course_id, canvas_user_id }) {
    const result = stmtUnsetClaim.run(canvas_user_id, course_id);
    if (result.changes === 0) {
      const e = new Error('not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
  }

  const stmtPurgeOrphanedPeople = db.prepare(
    'DELETE FROM people WHERE id NOT IN (SELECT person_id FROM course_people)'
  );

  function purgeOrphanedPeople() {
    return stmtPurgeOrphanedPeople.run().changes;
  }

  return { getCourse, createCourse, listCourses, updateCourse, deleteCourse, setCourseName, deleteCourseName, setCoursePeople, deleteCoursePeople, getCoursePeople, syncCourseCanvas, clearCourseCanvas, refreshCoursePeople, addCoursePerson, updateCoursePerson, removeCoursePerson, purgeOrphanedPeople, createAssignment, getAssignment, listAssignments, updateAssignment, deleteAssignment, getAssignmentPeople, listStudentAssignments, acceptAssignment, deleteAcceptance, getAcceptance, setAcceptanceUrls, getAssignmentWithCourse, getPersonByGithubUser, getClaim, getUnclaimedStudents, setClaim, unsetClaim, setCourseCollaborators };
}
