import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
    const course = createCourse({ github_org: 'my-org', canvas_course_id: '42' });
    assert.equal(course.github_org, 'my-org');
    assert.equal(course.canvas_course_id, '42');
    assert.ok(typeof course.id === 'number');
    assert.ok(typeof course.created_at === 'string' && course.created_at.length > 0);
    assert.ok('name' in course);
    assert.equal(course.name, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore createCourse: canvas_course_id defaults to null', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.equal(course.canvas_course_id, null);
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
    createCourse({ github_org: 'org-a', canvas_course_id: '1' });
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
    createCourse({ github_org: 'org-a', canvas_course_id: '99' });
    const [course] = listCourses();
    assert.ok('id' in course);
    assert.ok('github_org' in course);
    assert.ok('canvas_course_id' in course);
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

test('courseStore updateCourse: sets canvas_course_id on existing course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, updateCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org', canvas_course_id: null });
    const updated = updateCourse({ id: created.id, canvas_course_id: '999' });
    assert.equal(updated.canvas_course_id, '999');
    assert.equal(updated.github_org, 'my-org');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCourse: can set canvas_course_id to null', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, updateCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org', canvas_course_id: '42' });
    const updated = updateCourse({ id: created.id, canvas_course_id: null });
    assert.equal(updated.canvas_course_id, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCourse: returns updated course with all fields', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, updateCourse } = makeCourseStore(dbPath);
    const created = createCourse({ github_org: 'my-org' });
    const updated = updateCourse({ id: created.id, canvas_course_id: '7' });
    assert.ok('id' in updated);
    assert.ok('github_org' in updated);
    assert.ok('canvas_course_id' in updated);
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
      () => updateCourse({ id: 999, canvas_course_id: '1' }),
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
    const a = createCourse({ github_org: 'org-a', canvas_course_id: '1' });
    const b = createCourse({ github_org: 'org-b', canvas_course_id: '2' });
    updateCourse({ id: a.id, canvas_course_id: '99' });
    const bAfter = listCourses().find(c => c.id === b.id);
    assert.equal(bAfter.canvas_course_id, '2');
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
    addCoursePerson({ course_id: course.id, name: 'Alice', github_user: 'alice-gh' });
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
    const created = createCourse({ github_org: 'my-org', canvas_course_id: '42' });
    const course = getCourse(created.id);
    assert.equal(course.id, created.id);
    assert.equal(course.github_org, 'my-org');
    assert.equal(course.canvas_course_id, '42');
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

// setCoursePeople / getCoursePeople / deleteCoursePeople

test('courseStore setCoursePeople: stores people and getCoursePeople returns them with role', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [
      { id: 1, name: 'Alice', sis_id: 'alice', enrollments: [{ type: 'StudentEnrollment' }] },
      { id: 2, name: 'Bob', sis_id: 'bob', enrollments: [{ type: 'TeacherEnrollment' }] },
    ]});
    const people = getCoursePeople(course.id);
    assert.equal(people.length, 2);
    assert.ok(people.some(p => p.name === 'Alice' && p.role === 'StudentEnrollment'));
    assert.ok(people.some(p => p.name === 'Bob' && p.role === 'TeacherEnrollment'));
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCoursePeople: same person in two courses is stored once in people table', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    const alice = { id: 42, name: 'Alice', sis_id: 'alice', enrollments: [{ type: 'StudentEnrollment' }] };
    setCoursePeople({ course_id: a.id, people: [alice] });
    setCoursePeople({ course_id: b.id, people: [alice] });
    assert.equal(getCoursePeople(a.id).length, 1);
    assert.equal(getCoursePeople(b.id).length, 1);
    assert.equal(getCoursePeople(a.id)[0].canvas_user_id, '42');
    assert.equal(getCoursePeople(b.id)[0].canvas_user_id, '42');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCoursePeople: replaces existing people for a course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [{ id: 1, name: 'Alice', sis_id: 'alice', enrollments: [] }] });
    setCoursePeople({ course_id: course.id, people: [{ id: 2, name: 'Bob', sis_id: 'bob', enrollments: [] }] });
    const people = getCoursePeople(course.id);
    assert.equal(people.length, 1);
    assert.equal(people[0].name, 'Bob');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCoursePeople: upserts updated person info', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    setCoursePeople({ course_id: a.id, people: [{ id: 1, name: 'Alice Old', sis_id: 'alice', enrollments: [] }] });
    setCoursePeople({ course_id: b.id, people: [{ id: 1, name: 'Alice New', sis_id: 'alice', enrollments: [] }] });
    assert.equal(getCoursePeople(a.id)[0].name, 'Alice New');
    assert.equal(getCoursePeople(b.id)[0].name, 'Alice New');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setCoursePeople: role is null when enrollments is empty', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [{ id: 1, name: 'Alice', sis_id: 'alice', enrollments: [] }] });
    assert.equal(getCoursePeople(course.id)[0].role, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCoursePeople: removes people from course but not from other courses', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, deleteCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    const alice = { id: 1, name: 'Alice', sis_id: 'alice', enrollments: [] };
    setCoursePeople({ course_id: a.id, people: [alice] });
    setCoursePeople({ course_id: b.id, people: [alice] });
    deleteCoursePeople(a.id);
    assert.equal(getCoursePeople(a.id).length, 0);
    assert.equal(getCoursePeople(b.id).length, 1);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore deleteCoursePeople: is a no-op when course has no people', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, deleteCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.doesNotThrow(() => deleteCoursePeople(course.id));
  } finally {
    cleanup(dbPath);
  }
});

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

// refreshCoursePeople

function makeCanvasPerson(id, name, role = 'StudentEnrollment', sis_user_id) {
  return { id, name, sis_user_id: sis_user_id ?? `sis-${id}`, enrollments: [{ type: role }] };
}

test('courseStore refreshCoursePeople: adds new people not previously in course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice', 'StudentEnrollment')] });
    const people = getCoursePeople(course.id);
    assert.equal(people.length, 1);
    assert.equal(people[0].name, 'Alice');
    assert.equal(people[0].role, 'StudentEnrollment');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: updates name and role of existing person', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice', 'StudentEnrollment')] });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice Updated', 'TeacherEnrollment')] });
    const people = getCoursePeople(course.id);
    assert.equal(people.length, 1);
    assert.equal(people[0].name, 'Alice Updated');
    assert.equal(people[0].role, 'TeacherEnrollment');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: marks missing people as Lurker', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice'), makeCanvasPerson(2, 'Bob')] });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice')] });
    const people = getCoursePeople(course.id);
    assert.equal(people.length, 2);
    const bob = people.find(p => p.name === 'Bob');
    assert.ok(bob, 'Bob should still exist');
    assert.equal(bob.role, 'Lurker');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: does not re-lurk already-Lurker people', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice'), makeCanvasPerson(2, 'Bob')] });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice')] });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice')] });
    const people = getCoursePeople(course.id);
    const bob = people.find(p => p.name === 'Bob');
    assert.equal(bob.role, 'Lurker');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: already-Lurker not included in removed diff on repeat sync', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice'), makeCanvasPerson(2, 'Bob')] });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice')] });
    const diff = refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice')] });
    assert.equal(diff.removed.length, 0);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: re-adds previously Lurker person with active role if back in Canvas', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice'), makeCanvasPerson(2, 'Bob')] });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice')] });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice'), makeCanvasPerson(2, 'Bob', 'StudentEnrollment')] });
    const people = getCoursePeople(course.id);
    const bob = people.find(p => p.name === 'Bob');
    assert.equal(bob.role, 'StudentEnrollment');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: preserves github_user claim on existing person', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople, getCoursePeople, setClaim } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice')] });
    const alice = getCoursePeople(course.id)[0];
    setClaim({ course_id: course.id, person_id: alice.id, github_username: 'alice-gh' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice')] });
    const people = getCoursePeople(course.id);
    assert.equal(people[0].github_user, 'alice-gh');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: returns added/updated/removed diff', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice'), makeCanvasPerson(2, 'Bob')] });
    const diff = refreshCoursePeople({ course_id: course.id, people: [
      makeCanvasPerson(1, 'Alice Updated', 'TeacherEnrollment'),
      makeCanvasPerson(3, 'Carol'),
    ]});
    assert.equal(diff.added.length, 1);
    assert.equal(diff.added[0].name, 'Carol');
    assert.equal(diff.updated.length, 1);
    assert.equal(diff.updated[0].name, 'Alice Updated');
    assert.equal(diff.removed.length, 1);
    assert.equal(diff.removed[0].name, 'Bob');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: diff is empty when nothing changes', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const people = [makeCanvasPerson(1, 'Alice', 'StudentEnrollment')];
    refreshCoursePeople({ course_id: course.id, people });
    const diff = refreshCoursePeople({ course_id: course.id, people });
    assert.equal(diff.added.length, 0);
    assert.equal(diff.updated.length, 0);
    assert.equal(diff.removed.length, 0);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore refreshCoursePeople: manual lurker and canvas sync of same real person creates two entries', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, refreshCoursePeople, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    addCoursePerson({ course_id: course.id, name: 'Alice', role: 'Lurker' });
    const diff = refreshCoursePeople({ course_id: course.id, people: [makeCanvasPerson(1, 'Alice', 'StudentEnrollment')] });
    const people = getCoursePeople(course.id);
    // Both entries coexist: the manual Lurker has no canvas_user_id, the Canvas entry has one
    assert.equal(people.length, 2);
    const lurker = people.find(p => p.canvas_user_id === null);
    const canvasPerson = people.find(p => p.canvas_user_id === '1');
    assert.ok(lurker, 'manual lurker still present');
    assert.equal(lurker.role, 'Lurker');
    assert.ok(canvasPerson, 'canvas person added');
    assert.equal(canvasPerson.role, 'StudentEnrollment');
    assert.equal(diff.added.length, 1);
  } finally {
    cleanup(dbPath);
  }
});

// addCoursePerson

test('courseStore addCoursePerson: adds person to course and returns them', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Alice', role: 'StudentEnrollment', github_user: 'alice-gh' });
    assert.equal(person.name, 'Alice');
    assert.equal(person.role, 'StudentEnrollment');
    assert.equal(person.github_user, 'alice-gh');
    assert.ok(typeof person.id === 'number');
    assert.equal(person.canvas_user_id, null);
    const people = getCoursePeople(course.id);
    assert.equal(people.length, 1);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore addCoursePerson: allows null role and github_user', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Alice' });
    assert.equal(person.role, null);
    assert.equal(person.github_user, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore addCoursePerson: allows multiple manual people with null canvas_user_id', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const a = addCoursePerson({ course_id: course.id, name: 'Alice' });
    const b = addCoursePerson({ course_id: course.id, name: 'Bob' });
    assert.equal(a.canvas_user_id, null);
    assert.equal(b.canvas_user_id, null);
    assert.notEqual(a.id, b.id);
    assert.equal(getCoursePeople(course.id).length, 2);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore addCoursePerson: reuses existing person when github_user already belongs to another course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const courseA = createCourse({ github_org: 'org-a' });
    const courseB = createCourse({ github_org: 'org-b' });
    const inCourseA = addCoursePerson({ course_id: courseA.id, name: 'Alice', github_user: 'alice-gh' });
    const inCourseB = addCoursePerson({ course_id: courseB.id, name: 'Alice', github_user: 'alice-gh' });
    assert.equal(inCourseA.id, inCourseB.id);
    assert.equal(getCoursePeople(courseA.id).length, 1);
    assert.equal(getCoursePeople(courseB.id).length, 1);
    assert.equal(getCoursePeople(courseB.id)[0].github_user, 'alice-gh');
  } finally {
    cleanup(dbPath);
  }
});

// updateCoursePerson

test('courseStore updateCoursePerson: sets github_user on person', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, updateCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Alice', role: 'StudentEnrollment' });
    updateCoursePerson({ course_id: course.id, person_id: person.id, github_user: 'alice-gh' });
    assert.equal(getCoursePeople(course.id)[0].github_user, 'alice-gh');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCoursePerson: clears github_user when null', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, updateCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Alice', github_user: 'alice-gh' });
    updateCoursePerson({ course_id: course.id, person_id: person.id, github_user: null });
    assert.equal(getCoursePeople(course.id)[0].github_user, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCoursePerson: returns updated person', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, updateCoursePerson } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Alice' });
    const updated = updateCoursePerson({ course_id: course.id, person_id: person.id, github_user: 'alice-gh' });
    assert.equal(updated.github_user, 'alice-gh');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCoursePerson: does not change name or role', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, updateCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Alice', role: 'StudentEnrollment' });
    updateCoursePerson({ course_id: course.id, person_id: person.id, github_user: 'alice-gh' });
    const p = getCoursePeople(course.id)[0];
    assert.equal(p.name, 'Alice');
    assert.equal(p.role, 'StudentEnrollment');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCoursePerson: throws NOT_FOUND for unknown person', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, updateCoursePerson } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.throws(
      () => updateCoursePerson({ course_id: course.id, person_id: 999, github_user: 'x' }),
      err => err.code === 'NOT_FOUND'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore updateCoursePerson: throws DUPLICATE_GITHUB_USER when github_user belongs to another person', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, updateCoursePerson } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    addCoursePerson({ course_id: course.id, name: 'Alice', github_user: 'alice-gh' });
    const bob = addCoursePerson({ course_id: course.id, name: 'Bob' });
    assert.throws(
      () => updateCoursePerson({ course_id: course.id, person_id: bob.id, github_user: 'alice-gh' }),
      err => err.code === 'DUPLICATE_GITHUB_USER'
    );
  } finally {
    cleanup(dbPath);
  }
});

// removeCoursePerson

test('courseStore removeCoursePerson: removes Lurker from course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, removeCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Alice', role: 'Lurker' });
    removeCoursePerson({ course_id: course.id, person_id: person.id });
    assert.deepEqual(getCoursePeople(course.id), []);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore removeCoursePerson: throws FORBIDDEN for non-Lurker person', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, removeCoursePerson } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Alice', role: 'StudentEnrollment' });
    assert.throws(
      () => removeCoursePerson({ course_id: course.id, person_id: person.id }),
      err => err.code === 'FORBIDDEN'
    );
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
    const alice = addCoursePerson({ course_id: course.id, name: 'Alice', role: 'Lurker' });
    addCoursePerson({ course_id: course.id, name: 'Bob', role: 'Lurker' });
    removeCoursePerson({ course_id: course.id, person_id: alice.id });
    const people = getCoursePeople(course.id);
    assert.equal(people.length, 1);
    assert.equal(people[0].name, 'Bob');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore removeCoursePerson: does not affect same person in other course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, refreshCoursePeople, removeCoursePerson, getCoursePeople } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    // put Alice in both courses as Lurker via two syncs that then drop her
    refreshCoursePeople({ course_id: a.id, people: [makeCanvasPerson(1, 'Alice')] });
    refreshCoursePeople({ course_id: b.id, people: [makeCanvasPerson(1, 'Alice')] });
    refreshCoursePeople({ course_id: a.id, people: [] });
    refreshCoursePeople({ course_id: b.id, people: [] });
    const personInA = getCoursePeople(a.id)[0];
    removeCoursePerson({ course_id: a.id, person_id: personInA.id });
    assert.equal(getCoursePeople(a.id).length, 0);
    assert.equal(getCoursePeople(b.id).length, 1);
  } finally {
    cleanup(dbPath);
  }
});

// getClaim / getUnclaimedStudents / setClaim / unsetClaim

function makePerson(id, name, role = 'StudentEnrollment') {
  return { id, name, sis_user_id: `sis-${id}`, enrollments: [{ type: role }] };
}

test('courseStore getCoursePeople: includes github_user field', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople, setClaim } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [makePerson(1, 'Alice')] });
    const before = getCoursePeople(course.id);
    assert.equal(before[0].github_user, null);
    setClaim({ course_id: course.id, person_id: before[0].id, github_username: 'alice-gh' });
    const after = getCoursePeople(course.id);
    assert.equal(after[0].github_user, 'alice-gh');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getClaim: returns null when no claim exists', () => {
  const dbPath = tmpDb();
  try {
    const { getClaim } = makeCourseStore(dbPath);
    assert.equal(getClaim('alice-gh'), null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getClaim: returns claim row after setClaim', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople, setClaim, getClaim } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [makePerson(1, 'Alice')] });
    const alice = getCoursePeople(course.id)[0];
    setClaim({ course_id: course.id, person_id: alice.id, github_username: 'alice-gh' });
    const claim = getClaim('alice-gh');
    assert.ok(claim !== null);
    assert.equal(claim.name, 'Alice');
    assert.equal(claim.github_user, 'alice-gh');
    assert.equal(claim.github_org, 'my-org');
    assert.equal(claim.course_id, course.id);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getClaim: returns null after unsetClaim', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople, setClaim, getClaim, unsetClaim } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [makePerson(1, 'Alice')] });
    const alice = getCoursePeople(course.id)[0];
    setClaim({ course_id: course.id, person_id: alice.id, github_username: 'alice-gh' });
    unsetClaim({ course_id: course.id, person_id: alice.id });
    assert.equal(getClaim('alice-gh'), null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getUnclaimedStudents: returns all unclaimed entries for course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getUnclaimedStudents } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [makePerson(1, 'Alice'), makePerson(2, 'Bob')] });
    const students = getUnclaimedStudents(course.id);
    assert.equal(students.length, 2);
    const names = students.map(s => s.name);
    assert.ok(names.includes('Alice'));
    assert.ok(names.includes('Bob'));
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getUnclaimedStudents: excludes already-claimed entries', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople, setClaim, getUnclaimedStudents } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [makePerson(1, 'Alice'), makePerson(2, 'Bob')] });
    const alice = getCoursePeople(course.id).find(p => p.name === 'Alice');
    setClaim({ course_id: course.id, person_id: alice.id, github_username: 'alice-gh' });
    const students = getUnclaimedStudents(course.id);
    assert.equal(students.length, 1);
    assert.equal(students[0].name, 'Bob');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getUnclaimedStudents: returns entries of any role, not just students', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getUnclaimedStudents } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [
      makePerson(1, 'Alice', 'StudentEnrollment'),
      makePerson(2, 'Bob', 'TeacherEnrollment'),
    ]});
    const students = getUnclaimedStudents(course.id);
    assert.equal(students.length, 2);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setClaim: claims a manually-added person with no canvas_user_id', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, addCoursePerson, setClaim, getClaim, getUnclaimedStudents } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    const person = addCoursePerson({ course_id: course.id, name: 'Manual Person', role: 'Lurker' });
    assert.equal(person.canvas_user_id, null);
    assert.equal(getUnclaimedStudents(course.id).length, 1);
    setClaim({ course_id: course.id, person_id: person.id, github_username: 'manual-gh' });
    assert.equal(getClaim('manual-gh').name, 'Manual Person');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore getUnclaimedStudents: does not return entries from other courses', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getUnclaimedStudents } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    setCoursePeople({ course_id: a.id, people: [makePerson(1, 'Alice')] });
    setCoursePeople({ course_id: b.id, people: [makePerson(2, 'Bob')] });
    const studentsA = getUnclaimedStudents(a.id);
    assert.equal(studentsA.length, 1);
    assert.equal(studentsA[0].name, 'Alice');
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setClaim: sets github_user on matching entry', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople, setClaim, getClaim } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [makePerson(1, 'Alice')] });
    const alice = getCoursePeople(course.id)[0];
    setClaim({ course_id: course.id, person_id: alice.id, github_username: 'alice-gh' });
    assert.ok(getClaim('alice-gh') !== null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setClaim: throws SLOT_TAKEN when person not in course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setClaim } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.throws(
      () => setClaim({ course_id: course.id, person_id: 999, github_username: 'alice-gh' }),
      err => err.code === 'SLOT_TAKEN'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setClaim: throws SLOT_TAKEN when entry already has a github_user', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople, setClaim } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [makePerson(1, 'Alice')] });
    const alice = getCoursePeople(course.id)[0];
    setClaim({ course_id: course.id, person_id: alice.id, github_username: 'first-gh' });
    assert.throws(
      () => setClaim({ course_id: course.id, person_id: alice.id, github_username: 'second-gh' }),
      err => err.code === 'SLOT_TAKEN'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore setClaim: throws ALREADY_CLAIMED when github_username is already used elsewhere', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, getCoursePeople, setClaim } = makeCourseStore(dbPath);
    const a = createCourse({ github_org: 'org-a' });
    const b = createCourse({ github_org: 'org-b' });
    setCoursePeople({ course_id: a.id, people: [makePerson(1, 'Alice')] });
    setCoursePeople({ course_id: b.id, people: [makePerson(2, 'Alice2')] });
    const alice = getCoursePeople(a.id)[0];
    const alice2 = getCoursePeople(b.id)[0];
    setClaim({ course_id: a.id, person_id: alice.id, github_username: 'alice-gh' });
    assert.throws(
      () => setClaim({ course_id: b.id, person_id: alice2.id, github_username: 'alice-gh' }),
      err => err.code === 'ALREADY_CLAIMED'
    );
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore unsetClaim: clears github_user from entry', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, setCoursePeople, setClaim, unsetClaim, getCoursePeople } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    setCoursePeople({ course_id: course.id, people: [makePerson(1, 'Alice')] });
    const alice = getCoursePeople(course.id)[0];
    setClaim({ course_id: course.id, person_id: alice.id, github_username: 'alice-gh' });
    unsetClaim({ course_id: course.id, person_id: alice.id });
    assert.equal(getCoursePeople(course.id)[0].github_user, null);
  } finally {
    cleanup(dbPath);
  }
});

test('courseStore unsetClaim: throws NOT_FOUND when person not in course', () => {
  const dbPath = tmpDb();
  try {
    const { createCourse, unsetClaim } = makeCourseStore(dbPath);
    const course = createCourse({ github_org: 'my-org' });
    assert.throws(
      () => unsetClaim({ course_id: course.id, person_id: 999 }),
      err => err.code === 'NOT_FOUND'
    );
  } finally {
    cleanup(dbPath);
  }
});
