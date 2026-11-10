import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CommentHandler } from '../server/handlers/commentHandler.mjs';

function fakeRes() {
  return {
    status: null, body: '',
    writeHead(status) { this.status = status; },
    end(body = '') { this.body = body; },
  };
}

test('listEditableFiles returns only the graded file paths', () => {
  const calls = [];
  const commentStore = {
    getFilePoints(courseId, assignmentId) {
      calls.push([courseId, assignmentId]);
      return [
        { file_path: 'src/main/java/hw/Q1.java', total_points: 5, extra_credit: false },
        { file_path: 'answers/q2.md', total_points: 3, extra_credit: true },
      ];
    },
  };
  const handler = new CommentHandler({ commentStore });
  const res = fakeRes();
  handler.listEditableFiles()({ url: '/api/courses/4/assignments/9/editable-files' }, res);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { files: ['src/main/java/hw/Q1.java', 'answers/q2.md'] });
  assert.deepEqual(calls, [['4', '9']]);
});

test('listEditableFiles rejects a malformed path', () => {
  const handler = new CommentHandler({ commentStore: { getFilePoints: () => [] } });
  const res = fakeRes();
  handler.listEditableFiles()({ url: '/api/courses/x/assignments/9/editable-files' }, res);
  assert.equal(res.status, 400);
});
