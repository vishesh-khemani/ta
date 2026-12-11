import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoster } from '../public/admin/courses/course/rosterParse.js';

const ROLES = ['Student', 'TA', 'Teacher', 'Observer', 'Lurker'];
const parse = (text, defaultRole = 'Student') => parseRoster(text, { roles: ROLES, defaultRole });

test('one username per line takes the default role', () => {
  assert.deepEqual(parse('alice\nbob\n\n'), {
    people: [{ github_user: 'alice', role: 'Student' }, { github_user: 'bob', role: 'Student' }],
    problems: [],
  });
  assert.deepEqual(parse('alice', null).people, [{ github_user: 'alice', role: null }]);
});

test('a role on the line applies to its usernames, in any case', () => {
  assert.deepEqual(parse('alice, ta\ncarol\tTeacher\ndan eve').people, [
    { github_user: 'alice', role: 'TA' },
    { github_user: 'carol', role: 'Teacher' },
    { github_user: 'dan', role: 'Student' },
    { github_user: 'eve', role: 'Student' },
  ]);
});

test('accepts @names and GitHub profile links', () => {
  assert.deepEqual(parse('@alice\nhttps://github.com/bob-b/\ngithub.com/carol?tab=repos').people.map(p => p.github_user), ['alice', 'bob-b', 'carol']);
});

test('skips a header row, but only the first line', () => {
  assert.deepEqual(parse('GitHub Username, Role\nalice, TA').people, [{ github_user: 'alice', role: 'TA' }]);
  assert.deepEqual(parse('alice\nuser').people.map(p => p.github_user), ['alice', 'user']);
});

test('reports invalid usernames and confusing lines with their line numbers', () => {
  const { people, problems } = parse('alice\nbad_name\nbob TA Teacher\nTA\n-x');
  assert.deepEqual(people, [{ github_user: 'alice', role: 'Student' }]);
  assert.deepEqual(problems, [
    { line: 2, text: 'bad_name', error: 'not a valid GitHub username' },
    { line: 3, text: 'bob TA Teacher', error: 'more than one role on this line' },
    { line: 4, text: 'TA', error: 'no GitHub username on this line' },
    { line: 5, text: '-x', error: 'not a valid GitHub username' },
  ]);
});
