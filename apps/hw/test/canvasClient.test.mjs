import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCanvasClient, nextLink } from '../server/canvasClient.mjs';

function response(body, { status = 200, link = null } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => (name.toLowerCase() === 'link' ? link : null) },
    json: async () => body,
  };
}

test('nextLink: finds rel="next" among other links', () => {
  const header = '<https://c.edu/api/v1/x?page=1>; rel="current", <https://c.edu/api/v1/x?page=2>; rel="next", <https://c.edu/api/v1/x?page=5>; rel="last"';
  assert.equal(nextLink(header), 'https://c.edu/api/v1/x?page=2');
  assert.equal(nextLink('<https://c.edu/a>; rel="last"'), null);
  assert.equal(nextLink(null), null);
});

test('canvasClient: follows pagination and sends the token', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization });
    if (url.includes('page=2')) return response([{ id: 3 }]);
    return response([{ id: 1 }, { id: 2 }], { link: '<https://canvas.example.edu/api/v1/courses/5/assignment_groups?page=2>; rel="next"' });
  };
  const client = makeCanvasClient({ baseUrl: 'https://canvas.example.edu/', token: 'tok', fetchImpl });
  const groups = await client.listAssignmentGroups('5');
  assert.deepEqual(groups.map(g => g.id), [1, 2, 3]);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.startsWith('https://canvas.example.edu/api/v1/courses/5/assignment_groups?'));
  assert.ok(calls[0].url.includes('include%5B%5D=assignments'));
  assert.ok(calls[0].url.includes('per_page=100'));
  assert.ok(calls.every(c => c.auth === 'Bearer tok'));
});

test('canvasClient: never follows a next link to another host', async () => {
  const fetchImpl = async () => response([{ id: 1 }], { link: '<https://evil.example.com/steal>; rel="next"' });
  const client = makeCanvasClient({ baseUrl: 'https://canvas.example.edu', token: 'tok', fetchImpl });
  await assert.rejects(client.listStudentEnrollments('5'), /left https:\/\/canvas\.example\.edu/);
});

test('canvasClient: explains auth and not-found errors', async () => {
  const client401 = makeCanvasClient({ baseUrl: 'https://canvas.example.edu', token: 'bad', fetchImpl: async () => response({}, { status: 401 }) });
  await assert.rejects(client401.getCourse('5'), /rejected the token/);
  const client404 = makeCanvasClient({ baseUrl: 'https://canvas.example.edu', token: 'tok', fetchImpl: async () => response({}, { status: 404 }) });
  await assert.rejects(client404.getCourse('5'), /Check the Canvas course id/);
});

test('canvasClient: asks for grouped submissions for all students', async () => {
  let seen;
  const client = makeCanvasClient({ baseUrl: 'https://canvas.example.edu', token: 'tok', fetchImpl: async (url) => { seen = url; return response([]); } });
  await client.listSubmissionsByStudent('5');
  const params = new URL(seen).searchParams;
  assert.equal(params.get('student_ids[]'), 'all');
  assert.equal(params.get('grouped'), 'true');
});

test('canvasClient: reads and creates custom gradebook columns', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push({ url, method: opts.method, body: opts.body, type: opts.headers['Content-Type'] });
    return response(opts.method === 'POST' ? { id: 8, title: 'GitHub' } : [{ id: 7, title: 'GitHub' }]);
  };
  const client = makeCanvasClient({ baseUrl: 'https://canvas.example.edu', token: 'tok', fetchImpl });
  assert.deepEqual(await client.listCustomColumns('555'), [{ id: 7, title: 'GitHub' }]);
  await client.listCustomColumnData('555', 7);
  assert.deepEqual(await client.createCustomColumn('555', 'GitHub'), { id: 8, title: 'GitHub' });
  assert.match(seen[0].url, /\/api\/v1\/courses\/555\/custom_gradebook_columns\?.*include_hidden=true/);
  assert.match(seen[1].url, /\/api\/v1\/courses\/555\/custom_gradebook_columns\/7\/data\?.*include_hidden=true/);
  assert.equal(seen[2].method, 'POST');
  assert.equal(seen[2].type, 'application/x-www-form-urlencoded');
  assert.equal(seen[2].body, 'column%5Btitle%5D=GitHub');
});
