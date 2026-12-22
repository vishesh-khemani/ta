import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { makeCourseStore } from '../server/store/courseStore.mjs';

function tmpDb() {
  return path.join(os.tmpdir(), `courses-test-${Math.random().toString(36).slice(2)}.db`);
}

function cleanup(dbPath) {
  for (const suffix of ['', '-wal', '-shm']) {
    try { unlinkSync(dbPath + suffix); } catch {}
  }
}

// createCourse

test('courseStore createCourse: returns course with all fields', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.equal(course.github_org, 'my-org');
    assert.ok(typeof course.id === 'number');
    assert.ok(typeof course.created_at === 'string' && course.created_at.length > 0);
    assert.ok('name' in course);
    assert.equal(course.name, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore createCourse: solution_github_user defaults to null', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.equal(course.solution_github_user, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore createCourse: assigns autoincrement id', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    assert.ok(b.id > a.id);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore createCourse: throws DUPLICATE on duplicate github_org', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse } = makeCourseStore(dbPath);
    createCourse({ github_org: 'my-org' });
    assert.throws(
      () => createCourse({ github_org: 'my-org' }),
      err => err.code === 'DUPLICATE'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore createCourse: allows different orgs without error', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse } = makeCourseStore(dbPath);
    assert.doesNotThrow(() => {
      createCourse({ github_org: 'org-1' });
      createCourse({ github_org: 'org-2' });
    });
  } finally {
    cleanup(dbPath);
  }
});

// listCourses

test('courseStore listCourses: returns empty array when no courses', () => {
  const dbPath = tmpDb();
  try {
    const { listCourses } = makeCourseStore(dbPath);
    assert.deepEqual(listCourses(), []);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listCourses: returns all created courses', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, listCourses } = makeCourseStore(dbPath);
    createCourse({ github_org: 'org-a' });
    createCourse({ github_org: 'org-b' });
    const courses = listCourses();
    assert.equal(courses.length, 2);
    const orgs = courses.map(c => c.github_org);
    assert.ok(orgs.includes('org-a'));
    assert.ok(orgs.includes('org-b'));
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listCourses: returned rows include all schema fields', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, listCourses } = makeCourseStore(dbPath);
    createCourse({ github_org: 'org-a' });
    const [course] = listCourses();
    assert.ok('id' in course);
    assert.ok('github_org' in course);
    assert.ok('solution_github_user' in course);
    assert.ok('created_at' in course);
    assert.ok('name' in course);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore: table is created idempotently on repeated open', () => {
  const dbPath = tmpDb();
  try {
    makeCourseStore(dbPath).createCourse({ github_org: 'org-a' });
    const { listCourses } = makeCourseStore(dbPath);
    assert.equal(listCourses().length, 1);
  } finally {
    cleanup(dbPath);
  }
});

// updateCourse

test('courseStore updateCourse: sets solution_github_user on existing course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, updateCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    const updated = updateCourse({ id: created.id, solution_github_user: 'solver' });
    assert.equal(updated.solution_github_user, 'solver');
    assert.equal(updated.github_org, 'my-org');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCourse: can set solution_github_user to null', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, updateCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org', solution_github_user: 'solver' });
    const updated = updateCourse({ id: created.id, solution_github_user: null });
    assert.equal(updated.solution_github_user, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCourse: returns updated course with all fields', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, updateCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    const updated = updateCourse({ id: created.id, solution_github_user: 'solver' });
    assert.ok('id' in updated);
    assert.ok('github_org' in updated);
    assert.ok('solution_github_user' in updated);
    assert.ok('created_at' in updated);
    assert.ok('name' in updated);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCourse: throws NOT_FOUND for non-existent id', () => {
  const dbPath = tmpDb();
  try {
    const { updateCourse } = makeCourseStore(dbPath);
    assert.throws(
      () => updateCourse({ id: 999, solution_github_user: 'solver' }),
      err => err.code === 'NOT_FOUND'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCourse: does not affect other courses', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, updateCourse, listCourses } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a', solution_github_user: 'solver-a' });
    const b = createCourse({ github_org: 'org-b', solution_github_user: 'solver-b' });
    updateCourse({ id: a.id, solution_github_user: 'solver-99' });
    const bAfter = listCourses().find(c => c.id === b.id);
    assert.equal(bAfter.solution_github_user, 'solver-b');
  } finally {
    cleanup(dbPath);
  }
});

// deleteCourse

test('courseStore deleteCourse: removes the course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, deleteCourse, getCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    deleteCourse(course.id);
    assert.equal(getCourse(course.id), null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCourse: throws NOT_FOUND for non-existent id', () => {
  const dbPath = tmpDb();
  try {
    const { deleteCourse } = makeCourseStore(dbPath);
    assert.throws(
      () => deleteCourse(999),
      err => err.code === 'NOT_FOUND'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCourse: does not affect other courses', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, deleteCourse, getCourse } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    deleteCourse(a.id);
    assert.equal(getCourse(a.id), null);
    assert.ok(getCourse(b.id));
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCourse: removes course name, people, collaborators, assignments, and acceptances', () => {
  const dbPath = tmpDb();
  try {
    const {
      createCourse, deleteCourse, setCourseName, addCoursePerson, setCourseCollaborators,
      createAssignment, acceptAssignment, getAssignment, getAssignmentPeople,
    } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCourseName({ course_id: course.id, name: 'My Course' });
    addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    setCourseCollaborators({ course_id: course.id, github_users: ['ta1'] });
    const assignment = createAssignment({ course_id: course.id, template_repo: 'org/tmpl' });
    acceptAssignment({ assignment_id: assignment.id, github_user: 'alice-gh' });

    deleteCourse(course.id);

    assert.equal(getAssignment(assignment.id), null);
    assert.deepEqual(getAssignmentPeople(assignment.id), []);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCourse: allows creating a new course with the same github_org afterward', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, deleteCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    deleteCourse(course.id);
    const recreated = createCourse({ github_org: 'my-org' });
    assert.ok(recreated.id);
  } finally {
    cleanup(dbPath);
  }
});

// getCourse

test('courseStore getCourse: returns course with all fields including name', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, getCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org', solution_github_user: 'solver' });
    const course = getCourse(created.id);
    assert.equal(course.id, created.id);
    assert.equal(course.github_org, 'my-org');
    assert.equal(course.solution_github_user, 'solver');
    assert.ok('name' in course);
    assert.equal(course.name, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getCourse: returns null for non-existent id', () => {
  const dbPath = tmpDb();
  try {
    const { getCourse } = makeCourseStore(dbPath);
    assert.equal(getCourse(999), null);
  } finally {
    cleanup(dbPath);
  }
});

// setCourseName

test('courseStore setCourseName: sets name for existing course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseName, getCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    setCourseName({ course_id: created.id, name: 'Intro to CS' });
    assert.equal(getCourse(created.id).name, 'Intro to CS');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCourseName: upserts (overwrites existing name)', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseName, getCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    setCourseName({ course_id: created.id, name: 'Old Name' });
    setCourseName({ course_id: created.id, name: 'New Name' });
    assert.equal(getCourse(created.id).name, 'New Name');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCourseName: throws NOT_FOUND for non-existent course', () => {
  const dbPath = tmpDb();
  try {
    const { setCourseName } = makeCourseStore(dbPath);
    assert.throws(
      () => setCourseName({ course_id: 999, name: 'Intro to CS' }),
      err => err.code === 'NOT_FOUND'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCourseName: returns updated course with name', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseName } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    const updated = setCourseName({ course_id: created.id, name: 'Intro to CS' });
    assert.equal(updated.name, 'Intro to CS');
    assert.equal(updated.github_org, 'my-org');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listCourses: name is null when not set', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, listCourses } = makeCourseStore(dbPath);
    createCourse({ github_org: 'my-org' });
    const [course] = listCourses();
    assert.ok('name' in course);
    assert.equal(course.name, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listCourses: includes name when set', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseName, listCourses } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    setCourseName({ course_id: created.id, name: 'Intro to CS' });
    const [course] = listCourses();
    assert.equal(course.name, 'Intro to CS');
  } finally {
    cleanup(dbPath);
  }
});

// deleteCourseName

test('courseStore deleteCourseName: removes name from course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseName, deleteCourseName, getCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    setCourseName({ course_id: created.id, name: 'Intro to CS' });
    deleteCourseName(created.id);
    assert.equal(getCourse(created.id).name, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCourseName: is a no-op when course has no name', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, deleteCourseName, getCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    assert.doesNotThrow(() => deleteCourseName(created.id));
    assert.equal(getCourse(created.id).name, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCourseName: is a no-op for non-existent course id', () => {
  const dbPath = tmpDb();
  try {
    const { deleteCourseName } = makeCourseStore(dbPath);
    assert.doesNotThrow(() => deleteCourseName(999));
  } finally {
    cleanup(dbPath);
  }
});

// getCoursePeople

test('courseStore getCoursePeople: returns empty array when course has no people', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.deepEqual(getCoursePeople(course.id), []);
  } finally {
    cleanup(dbPath);
  }
});

// createAssignment

test('courseStore createAssignment: returns assignment with all fields', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id, template_repo: 'hw1' });
    assert.equal(a.course_id, course.id);
    assert.equal(a.template_repo, 'hw1');
    assert.equal(a.status, 'UNPUBLISHED');
    assert.ok(typeof a.id === 'number');
    assert.ok(typeof a.created_at === 'string' && a.created_at.length > 0);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore createAssignment: status defaults to UNPUBLISHED', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    assert.equal(a.status, 'UNPUBLISHED');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore createAssignment: template_repo defaults to null', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    assert.equal(a.template_repo, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore createAssignment: assigns autoincrement id', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    const b = createAssignment({ course_id: course.id });
    assert.ok(b.id > a.id);
  } finally {
    cleanup(dbPath);
  }
});

// getAssignment

test('courseStore getAssignment: returns assignment by id', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, getAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const created = createAssignment({ course_id: course.id, template_repo: 'hw1' });
    const fetched = getAssignment(created.id);
    assert.equal(fetched.id, created.id);
    assert.equal(fetched.template_repo, 'hw1');
    assert.equal(fetched.status, 'UNPUBLISHED');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getAssignment: returns null for non-existent id', () => {
  const dbPath = tmpDb();
  try {
    const { getAssignment } = makeCourseStore(dbPath);
    assert.equal(getAssignment(999), null);
  } finally {
    cleanup(dbPath);
  }
});

// listAssignments

test('courseStore listAssignments: returns empty array when no assignments', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, listAssignments } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.deepEqual(listAssignments(course.id), []);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listAssignments: returns all assignments for course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, listAssignments } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    createAssignment({ course_id: course.id, template_repo: 'hw1' });
    createAssignment({ course_id: course.id, template_repo: 'hw2' });
    const result = listAssignments(course.id);
    assert.equal(result.length, 2);
    const repos = result.map(a => a.template_repo);
    assert.ok(repos.includes('hw1'));
    assert.ok(repos.includes('hw2'));
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listAssignments: does not return assignments from other courses', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, listAssignments } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    createAssignment({ course_id: a.id, template_repo: 'hw1' });
    createAssignment({ course_id: b.id, template_repo: 'hw2' });
    assert.equal(listAssignments(a.id).length, 1);
    assert.equal(listAssignments(a.id)[0].template_repo, 'hw1');
    assert.equal(listAssignments(b.id).length, 1);
    assert.equal(listAssignments(b.id)[0].template_repo, 'hw2');
  } finally {
    cleanup(dbPath);
  }
});

// updateAssignment

test('courseStore updateAssignment: updates template_repo and status', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, updateAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id, template_repo: 'hw1' });
    const updated = updateAssignment({ id: a.id, template_repo: 'hw2', status: 'PUBLISHED' });
    assert.equal(updated.template_repo, 'hw2');
    assert.equal(updated.status, 'PUBLISHED');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateAssignment: preserves fields not specified', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, updateAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id, template_repo: 'hw1' });
    const updated = updateAssignment({ id: a.id, status: 'PUBLISHED' });
    assert.equal(updated.template_repo, 'hw1');
    assert.equal(updated.status, 'PUBLISHED');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateAssignment: throws NOT_FOUND for non-existent id', () => {
  const dbPath = tmpDb();
  try {
    const { updateAssignment } = makeCourseStore(dbPath);
    assert.throws(
      () => updateAssignment({ id: 999, status: 'PUBLISHED' }),
      err => err.code === 'NOT_FOUND'
    );
  } finally {
    cleanup(dbPath);
  }
});

// deleteAssignment

test('courseStore deleteAssignment: removes the assignment', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, deleteAssignment, getAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    deleteAssignment(a.id);
    assert.equal(getAssignment(a.id), null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteAssignment: throws NOT_FOUND for non-existent id', () => {
  const dbPath = tmpDb();
  try {
    const { deleteAssignment } = makeCourseStore(dbPath);
    assert.throws(
      () => deleteAssignment(999),
      err => err.code === 'NOT_FOUND'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteAssignment: does not affect other assignments', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, deleteAssignment, getAssignment } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id, template_repo: 'hw1' });
    const b = createAssignment({ course_id: course.id, template_repo: 'hw2' });
    deleteAssignment(a.id);
    assert.equal(getAssignment(b.id).template_repo, 'hw2');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteAssignment: removes an assignment that has acceptances, along with them', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, acceptAssignment, deleteAssignment, getAssignment, getAcceptance } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id, template_repo: 'hw1' });
    const b = createAssignment({ course_id: course.id, template_repo: 'hw2' });
    acceptAssignment({ assignment_id: a.id, github_user: 'alice' });
    acceptAssignment({ assignment_id: b.id, github_user: 'alice' });
    deleteAssignment(a.id);
    assert.equal(getAssignment(a.id), null);
    assert.equal(getAcceptance({ assignment_id: a.id, github_user: 'alice' }), null);
    assert.notEqual(getAcceptance({ assignment_id: b.id, github_user: 'alice' }), null);
  } finally {
    cleanup(dbPath);
  }
});

// addCoursePerson

test('courseStore addCoursePerson: adds person to course and returns them', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, github_user: 'alice-gh', role: 'Student' });
    assert.equal(person.github_user, 'alice-gh');
    assert.equal(person.role, 'Student');
    assert.ok(typeof person.id === 'number');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore addCoursePerson: allows null role', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    assert.equal(person.role, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore addCoursePerson: allows multiple people in a course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    addCoursePerson({ course_id: course.id, github_user: 'bob-gh' });
    assert.equal(getCoursePeople(course.id).length, 2);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore addCoursePerson: reuses existing person when github_user already belongs to another course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, getPersonByGithubUser } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    addCoursePerson({ course_id: a.id, github_user: 'alice-gh' });
    addCoursePerson({ course_id: b.id, github_user: 'alice-gh' });
    const person = getPersonByGithubUser('alice-gh');
    assert.ok(person);
  } finally {
    cleanup(dbPath);
  }
});

// removeCoursePerson

test('courseStore removeCoursePerson: removes person from course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, removeCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    removeCoursePerson({ course_id: course.id, person_id: person.id });
    assert.deepEqual(getCoursePeople(course.id), []);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore removeCoursePerson: throws NOT_FOUND for unknown person', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, removeCoursePerson } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.throws(
      () => removeCoursePerson({ course_id: course.id, person_id: 999 }),
      err => err.code === 'NOT_FOUND'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore removeCoursePerson: does not affect other people in course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, removeCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const alice = addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    addCoursePerson({ course_id: course.id, github_user: 'bob-gh' });
    removeCoursePerson({ course_id: course.id, person_id: alice.id });
    const remaining = getCoursePeople(course.id);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].github_user, 'bob-gh');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore removeCoursePerson: does not affect same person in other course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, removeCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    const personInA = addCoursePerson({ course_id: a.id, github_user: 'alice-gh' });
    addCoursePerson({ course_id: b.id, github_user: 'alice-gh' });
    removeCoursePerson({ course_id: a.id, person_id: personInA.id });
    assert.deepEqual(getCoursePeople(a.id), []);
    assert.equal(getCoursePeople(b.id).length, 1);
  } finally {
    cleanup(dbPath);
  }
});

// getCoursePeople

test('courseStore getCoursePeople: includes github_user and role fields', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    addCoursePerson({ course_id: course.id, github_user: 'alice-gh', role: 'Student' });
    const [person] = getCoursePeople(course.id);
    assert.equal(person.github_user, 'alice-gh');
    assert.equal(person.role, 'Student');
  } finally {
    cleanup(dbPath);
  }
});

// getPersonByGithubUser

test('courseStore getPersonByGithubUser: returns person when found', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, getPersonByGithubUser } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    const person = getPersonByGithubUser('alice-gh');
    assert.equal(person.github_user, 'alice-gh');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getPersonByGithubUser: returns null when not found', () => {
  const dbPath = tmpDb();
  try {
    const { getPersonByGithubUser } = makeCourseStore(dbPath);
    assert.equal(getPersonByGithubUser('nobody'), null);
  } finally {
    cleanup(dbPath);
  }
});

// purgeOrphanedPeople

test('courseStore purgeOrphanedPeople: removes people not in any course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, removeCoursePerson, purgeOrphanedPeople, getPersonByGithubUser } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    removeCoursePerson({ course_id: course.id, person_id: person.id });
    purgeOrphanedPeople();
    assert.equal(getPersonByGithubUser('alice-gh'), null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore purgeOrphanedPeople: does not remove people still in a course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, purgeOrphanedPeople, getPersonByGithubUser } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    purgeOrphanedPeople();
    assert.ok(getPersonByGithubUser('alice-gh'));
  } finally {
    cleanup(dbPath);
  }
});

// setCourseCollaborators

test('courseStore setCourseCollaborators: sets collaborators for a course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseCollaborators, getCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCourseCollaborators({ course_id: course.id, github_users: ['ta1', 'ta2'] });
    assert.deepEqual(getCourse(course.id).collaborators, ['ta1', 'ta2']);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCourseCollaborators: replaces existing collaborators', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseCollaborators, getCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCourseCollaborators({ course_id: course.id, github_users: ['ta1'] });
    setCourseCollaborators({ course_id: course.id, github_users: ['ta2'] });
    assert.deepEqual(getCourse(course.id).collaborators, ['ta2']);
  } finally {
    cleanup(dbPath);
  }
});

// assignment acceptances

test('courseStore acceptAssignment/getAcceptance: records and retrieves acceptance', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, acceptAssignment, getAcceptance } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    acceptAssignment({ assignment_id: a.id, github_user: 'alice-gh' });
    const acceptance = getAcceptance({ assignment_id: a.id, github_user: 'alice-gh' });
    assert.ok(acceptance);
    assert.equal(acceptance.github_user, 'alice-gh');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteAcceptance: removes acceptance record', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, acceptAssignment, deleteAcceptance, getAcceptance } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    acceptAssignment({ assignment_id: a.id, github_user: 'alice-gh' });
    deleteAcceptance({ assignment_id: a.id, github_user: 'alice-gh' });
    assert.equal(getAcceptance({ assignment_id: a.id, github_user: 'alice-gh' }), null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setAcceptanceUrls: sets repo_url and pr_url on acceptance', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, acceptAssignment, setAcceptanceUrls, getAcceptance } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    acceptAssignment({ assignment_id: a.id, github_user: 'alice-gh' });
    setAcceptanceUrls({ assignment_id: a.id, github_user: 'alice-gh', repo_url: 'https://github.com/org/repo', pr_url: 'https://github.com/org/repo/pull/1' });
    const acceptance = getAcceptance({ assignment_id: a.id, github_user: 'alice-gh' });
    assert.equal(acceptance.repo_url, 'https://github.com/org/repo');
    assert.equal(acceptance.pr_url, 'https://github.com/org/repo/pull/1');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getAssignmentPeople: lists course people with acceptance status', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, createAssignment, acceptAssignment, getAssignmentPeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    addCoursePerson({ course_id: course.id, github_user: 'alice-gh' });
    addCoursePerson({ course_id: course.id, github_user: 'bob-gh' });
    const a = createAssignment({ course_id: course.id });
    acceptAssignment({ assignment_id: a.id, github_user: 'alice-gh' });
    const people = getAssignmentPeople(a.id);
    assert.equal(people.length, 2);
    const alice = people.find(p => p.github_user === 'alice-gh');
    const bob = people.find(p => p.github_user === 'bob-gh');
    assert.equal(alice.accepted, true);
    assert.equal(bob.accepted, false);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listStudentAssignments: marks accepted status per assignment', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, updateAssignment, acceptAssignment, listStudentAssignments } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    updateAssignment({ id: a.id, status: 'PUBLISHED' });
    acceptAssignment({ assignment_id: a.id, github_user: 'alice-gh' });
    const assignments = listStudentAssignments(course.id, 'alice-gh');
    assert.equal(assignments.length, 1);
    assert.equal(assignments[0].accepted, true);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listStudentAssignments: PREVIEW assignments are visible only to the solution user', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, updateAssignment, listStudentAssignments } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org', solution_github_user: 'Sol-User' });
    const a = createAssignment({ course_id: course.id });
    updateAssignment({ id: a.id, status: 'PREVIEW' });
    assert.deepEqual(listStudentAssignments(course.id, 'alice-gh'), []);
    const forSolution = listStudentAssignments(course.id, 'sol-user');
    assert.equal(forSolution.length, 1);
    assert.equal(forSolution[0].status, 'PREVIEW');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listStudentAssignments: PREVIEW is hidden when the course has no solution user', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, updateAssignment, listStudentAssignments } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = createAssignment({ course_id: course.id });
    updateAssignment({ id: a.id, status: 'PREVIEW' });
    assert.deepEqual(listStudentAssignments(course.id, 'alice-gh'), []);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listStudentAssignments: excludes UNPUBLISHED assignments', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, listStudentAssignments } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    createAssignment({ course_id: course.id });
    assert.deepEqual(listStudentAssignments(course.id, 'alice-gh'), []);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getAssignmentWithCourse: returns assignment joined with course fields', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, getAssignmentWithCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org', solution_github_user: 'solver' });
    const a = createAssignment({ course_id: course.id });
    const result = getAssignmentWithCourse(a.id);
    assert.equal(result.github_org, 'my-org');
    assert.equal(result.solution_github_user, 'solver');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getAssignmentWithCourse: returns null for non-existent id', () => {
  const dbPath = tmpDb();
  try {
    const { getAssignmentWithCourse } = makeCourseStore(dbPath);
    assert.equal(getAssignmentWithCourse(999), null);
  } finally {
    cleanup(dbPath);
  }
});

// listCourseRolesForUser

test('courseStore listCourseRolesForUser: returns course roles for a user, matching case-insensitively', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, listCourseRolesForUser } = makeCourseStore(dbPath);
    const c1 = createCourse({ github_org: 'org-1' });
    const c2 = createCourse({ github_org: 'org-2' });
    addCoursePerson({ course_id: c1.id, github_user: 'Alice-GH', role: 'TA' });
    addCoursePerson({ course_id: c2.id, github_user: 'Alice-GH', role: 'Student' });
    addCoursePerson({ course_id: c1.id, github_user: 'bob', role: 'TA' });
    assert.deepEqual(listCourseRolesForUser('alice-gh'), [
      { course_id: c1.id, role: 'TA' },
      { course_id: c2.id, role: 'Student' },
    ]);
    assert.deepEqual(listCourseRolesForUser('nobody'), []);
  } finally {
    cleanup(dbPath);
  }
});

// grade settings

test('courseStore grade settings: Canvas course and thresholds save separately', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, getCourse, listCourses, getGradeSettings, setCanvasCourseId, setGpaThresholds } = makeCourseStore(dbPath);
    const { id } = createCourse({ github_org: 'my-org' });
    assert.deepEqual(getGradeSettings(id), { canvas_course_id: null, gpa_threshold_2: null, gpa_threshold_4: null });
    assert.equal(getCourse(id).canvas_course_id, null);

    setGpaThresholds({ course_id: id, gpa_threshold_2: 70, gpa_threshold_4: 95.5 });
    setCanvasCourseId({ course_id: id, canvas_course_id: '123' });
    assert.deepEqual(getGradeSettings(id), { canvas_course_id: '123', gpa_threshold_2: 70, gpa_threshold_4: 95.5 });
    // The course itself carries its Canvas course.
    assert.equal(getCourse(id).canvas_course_id, '123');
    assert.equal(listCourses()[0].canvas_course_id, '123');

    // Each write leaves the other's columns alone.
    setCanvasCourseId({ course_id: id, canvas_course_id: null });
    assert.deepEqual(getGradeSettings(id), { canvas_course_id: null, gpa_threshold_2: 70, gpa_threshold_4: 95.5 });
    setCanvasCourseId({ course_id: id, canvas_course_id: '456' });
    setGpaThresholds({ course_id: id, gpa_threshold_2: null, gpa_threshold_4: null });
    assert.deepEqual(getGradeSettings(id), { canvas_course_id: '456', gpa_threshold_2: null, gpa_threshold_4: null });
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCourse: removes grade settings', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, deleteCourse, getGradeSettings, setCanvasCourseId } = makeCourseStore(dbPath);
    const { id } = createCourse({ github_org: 'my-org' });
    setCanvasCourseId({ course_id: id, canvas_course_id: '123' });
    deleteCourse(id);
    assert.equal(getGradeSettings(id).canvas_course_id, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore grade settings survive reopening (the courses migration leaves them alone)', () => {
  const dbPath = tmpDb();
  try {
    const first = makeCourseStore(dbPath);
    const { id } = first.createCourse({ github_org: 'my-org' });
    first.setCanvasCourseId({ course_id: id, canvas_course_id: '123' });
    first.setGpaThresholds({ course_id: id, gpa_threshold_2: 70, gpa_threshold_4: 95 });
    const second = makeCourseStore(dbPath);
    assert.deepEqual(second.getGradeSettings(id), { canvas_course_id: '123', gpa_threshold_2: 70, gpa_threshold_4: 95 });
    assert.equal(second.getCourse(id).canvas_course_id, '123');
  } finally {
    cleanup(dbPath);
  }
});

// archiving

test('courseStore setCourseArchived: sets and clears archived_at', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseArchived, getCourse } = makeCourseStore(dbPath);
    const { id } = createCourse({ github_org: 'my-org' });
    assert.equal(getCourse(id).archived_at, null);
    const archived = setCourseArchived({ id, archived: true });
    assert.ok(typeof archived.archived_at === 'string' && archived.archived_at.length > 0);
    assert.equal(getCourse(id).archived_at, archived.archived_at);
    assert.equal(setCourseArchived({ id, archived: false }).archived_at, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCourseArchived: throws NOT_FOUND for non-existent id', () => {
  const dbPath = tmpDb();
  try {
    const { setCourseArchived } = makeCourseStore(dbPath);
    assert.throws(() => setCourseArchived({ id: 999, archived: true }), err => err.code === 'NOT_FOUND');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listCourses: archived courses come last', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCourseArchived, listCourses } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    const c = createCourse({ github_org: 'org-c' });
    setCourseArchived({ id: a.id, archived: true });
    const ids = listCourses().map(x => x.id);
    assert.equal(ids[ids.length - 1], a.id);
    assert.deepEqual(new Set(ids.slice(0, 2)), new Set([b.id, c.id]));
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore listCourseRolesForUser: leaves out archived courses', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, setCourseArchived, listCourseRolesForUser } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    addCoursePerson({ course_id: a.id, github_user: 'alice', role: 'Student' });
    addCoursePerson({ course_id: b.id, github_user: 'alice', role: 'TA' });
    setCourseArchived({ id: a.id, archived: true });
    assert.deepEqual(listCourseRolesForUser('alice'), [{ course_id: b.id, role: 'TA' }]);
    setCourseArchived({ id: a.id, archived: false });
    assert.equal(listCourseRolesForUser('alice').length, 2);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getAssignmentWithCourse: includes the course archived_at', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, createAssignment, setCourseArchived, getAssignmentWithCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'org-a' });
    const assignment = createAssignment({ course_id: course.id });
    assert.equal(getAssignmentWithCourse(assignment.id).archived_at, null);
    setCourseArchived({ id: course.id, archived: true });
    assert.ok(getAssignmentWithCourse(assignment.id).archived_at);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore: adds archived_at to an older courses table, through the Canvas-removal migration', () => {
  const dbPath = tmpDb();
  try {
    const old = new Database(dbPath);
    old.exec(`
      CREATE TABLE courses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        github_org TEXT NOT NULL UNIQUE,
        canvas_course_id TEXT,
        solution_github_user TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO courses (github_org, canvas_course_id) VALUES ('old-org', '42');
    `);
    old.close();
    const { listCourses, setCourseArchived } = makeCourseStore(dbPath);
    const [course] = listCourses();
    assert.equal(course.github_org, 'old-org');
    assert.equal(course.archived_at, null);
    setCourseArchived({ id: course.id, archived: true });
    // Reopening keeps the value.
    assert.ok(makeCourseStore(dbPath).getCourse(course.id).archived_at);
  } finally {
    cleanup(dbPath);
  }
});
