// Counts the student's edits per file and minute for the edit-activity
// report graders see: characters typed, pasted (from inside the workspace),
// undone or redone, and deleted; active time; and pastes the guard blocked.
// Only counts leave the browser, never what was typed or pasted.

const BUCKET_MS = 60 * 1000;
// A pause longer than this between edits isn't counted as active time.
const IDLE_MS = 30 * 1000;

export class ActivityTracker {
  constructor({ now = () => Date.now() } = {}) {
    this._now = now;
    this._rows = new Map(); // `${path}\0${start}` -> row
    this._lastEditAt = null;
  }

  _row(path, start = this._bucket()) {
    const key = `${path}\0${start}`;
    if (!this._rows.has(key)) {
      this._rows.set(key, {
        path, start, typed: 0, paste: 0, history: 0, deleted: 0, max_paste: 0,
        changes: 0, active_ms: 0, blocked_pastes: 0, blocked_chars: 0,
      });
    }
    return this._rows.get(key);
  }

  _bucket() {
    const t = this._now();
    return t - (t % BUCKET_MS);
  }

  // edit: { kind, inserted, removed } from CodeEditor.onEdit.
  edit(path, { kind, inserted, removed }) {
    if (kind === 'other') return;
    const t = this._now();
    const row = this._row(path);
    if (this._lastEditAt !== null) row.active_ms += Math.min(Math.max(t - this._lastEditAt, 0), IDLE_MS);
    this._lastEditAt = t;
    row.changes++;
    row.deleted += removed;
    if (kind === 'typed') {
      row.typed += inserted;
    } else if (kind === 'paste') {
      row.paste += inserted;
      row.max_paste = Math.max(row.max_paste, inserted);
    } else if (kind === 'history') {
      row.history += inserted;
    }
  }

  blocked(path, { chars }) {
    const row = this._row(path);
    row.blocked_pastes++;
    row.blocked_chars += chars;
  }

  get pending() {
    return this._rows.size > 0;
  }

  // Everything counted so far; the tracker starts over.
  take() {
    const rows = [...this._rows.values()];
    this._rows.clear();
    return rows;
  }

  // Puts back rows that couldn't be sent.
  putBack(rows) {
    for (const r of rows) {
      const row = this._row(r.path, r.start);
      for (const k of ['typed', 'paste', 'history', 'deleted', 'changes', 'active_ms', 'blocked_pastes', 'blocked_chars']) row[k] += r[k];
      row.max_paste = Math.max(row.max_paste, r.max_paste);
    }
  }

  // The report body: each row's minute as how long ago it started, since
  // the server buckets on its own clock.
  payload(rows) {
    const now = this._now();
    return { rows: rows.map(({ start, ...counts }) => ({ ...counts, ago_ms: Math.max(now - start, 0) })) };
  }
}
