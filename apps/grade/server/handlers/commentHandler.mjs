export class CommentHandler {
  constructor({ cookiePat, commentStore, cloneStore }) {
    this._cookiePat = cookiePat;
    this._commentStore = commentStore;
    this._cloneStore = cloneStore;
  }

  list() {
    return (req, res) => {
      const u = new URL(req.url, 'http://localhost');
      const m = u.pathname.match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/comments$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repo] = m;
      const filePath = u.searchParams.get('filePath');
      const decodedRepo = decodeURIComponent(repo);
      if (!filePath) {
        const comments = this._commentStore.listCommentsForRepo(courseId, assignmentId, decodedRepo);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ comments }));
        return;
      }
      const comments = this._commentStore.listComments(courseId, assignmentId, decodedRepo, filePath);
      const suggestions = this._commentStore.listSuggestions(courseId, assignmentId, filePath);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ comments, suggestions }));
    };
  }

  create() {
    return async (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/comments$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repo] = m;
      let body;
      try { body = await readBody(req); } catch { res.writeHead(400); res.end(); return; }
      const { filePath, lineNumber, body: text, points } = body;
      if (!filePath || lineNumber == null || !text) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'filePath, lineNumber, and body are required' }));
        return;
      }
      const comment = this._commentStore.addComment(
        courseId, assignmentId, decodeURIComponent(repo),
        filePath, lineNumber, text, points ?? null,
      );
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(comment));
    };
  }

  update() {
    return async (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/comments\/(\d+)$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, , id] = m;
      if (!this._inScope(parseInt(id, 10), courseId, assignmentId)) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'not found' })); return; }
      let body;
      try { body = await readBody(req); } catch { res.writeHead(400); res.end(); return; }
      const { body: text, points } = body;
      if (!text) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'body is required' }));
        return;
      }
      const comment = this._commentStore.updateComment(parseInt(id, 10), text, points ?? null);
      if (!comment) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'not found' })); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(comment));
    };
  }

  remove() {
    return (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/repos\/([^/]+)\/comments\/(\d+)$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId, repo, id] = m;
      const numId = parseInt(id, 10);
      const comment = this._commentStore.getComment(numId);
      if (comment && !this._inScope(numId, courseId, assignmentId)) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'not found' })); return; }
      if (comment) {
        const push = this._commentStore.getFeedbackPush(courseId, assignmentId, decodeURIComponent(repo));
        if (push) {
          const norm = push.pushed_at.replace('T', ' ').slice(0, 19);
          if (comment.created_at <= norm) {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Cannot delete a comment that has already been posted' }));
            return;
          }
        }
      }
      this._commentStore.deleteComment(numId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };
  }

  listCommentsByAssignment() {
    return (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/comments$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      const comments = this._commentStore.getReusedCommentsWithRepos(courseId, assignmentId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ comments }));
    };
  }

  listFilePoints() {
    return (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/file-points$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      const filePoints = this._commentStore.getFilePoints(courseId, assignmentId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ filePoints }));
    };
  }

  // Student-facing: hw's workspace lets students edit only graded files. Paths
  // only, no points or grading data, so it needs no grader access.
  listEditableFiles() {
    return (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/editable-files$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      const files = this._commentStore.getFilePoints(courseId, assignmentId).map(fp => fp.file_path);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ files }));
    };
  }

  setFilePoints() {
    return async (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/file-points$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      let body;
      try { body = await readBody(req); } catch { res.writeHead(400); res.end(); return; }
      const { filePath, totalPoints, extraCredit } = body;
      if (!filePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'filePath is required' }));
        return;
      }
      if (totalPoints == null) {
        this._commentStore.deleteFilePoints(courseId, assignmentId, filePath);
      } else {
        this._commentStore.setFilePoints(courseId, assignmentId, filePath, totalPoints, extraCredit);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };
  }

  scores() {
    return (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/scores$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      const scores = this._commentStore.getScores(courseId, assignmentId);
      const commentCounts = this._commentStore.getCommentFileCounts(courseId, assignmentId);
      const reusedComments = this._commentStore.getReusedComments(courseId, assignmentId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ scores, commentCounts, reusedComments }));
    };
  }

  // Access is granted per course, so a comment id must belong to the course
  // and assignment in the URL.
  _inScope(commentId, courseId, assignmentId) {
    const c = this._commentStore.getComment(commentId);
    return !!c && String(c.course_id) === courseId && String(c.assignment_id) === assignmentId;
  }

  deleteAssignmentData() {
    return (req, res) => {
      const m = new URL(req.url, 'http://localhost').pathname
        .match(/^\/api\/courses\/(\d+)\/assignments\/(\d+)\/grading-data$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const [, courseId, assignmentId] = m;
      this._cloneStore?.deleteByAssignment(courseId, assignmentId);
      this._commentStore.deleteByAssignment(courseId, assignmentId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('invalid JSON')); } });
    req.on('error', reject);
  });
}
