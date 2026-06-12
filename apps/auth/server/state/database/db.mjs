import Database from 'better-sqlite3';
import { resolve } from 'path';
import { homedir } from 'os';

function resolvePath(p) {
  if (p === ':memory:') return p;
  return p.startsWith('~') ? resolve(homedir(), p.slice(2)) : resolve(p);
}

export class DB {
  constructor(dbPath) {
    this.db = new Database(resolvePath(dbPath));
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
  }

  createTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id                TEXT PRIMARY KEY,
        github_username   TEXT NOT NULL UNIQUE,
        github_name       TEXT,
        github_avatar_url TEXT,
        created_at        INTEGER NOT NULL
      );
    `);

    for (const col of ['github_name TEXT', 'github_avatar_url TEXT']) {
      try { this.db.exec(`ALTER TABLE users ADD COLUMN ${col}`); } catch {}
    }
  }

  getUser(github_username) {
    return this.db.prepare('SELECT * FROM users WHERE github_username = ?').get(github_username) ?? null;
  }

  getUserById(id) {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) ?? null;
  }

  upsertUser(id, github_username, github_name, github_avatar_url) {
    this.db.prepare(`
      INSERT INTO users (id, github_username, github_name, github_avatar_url, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(github_username) DO UPDATE SET
        github_name       = excluded.github_name,
        github_avatar_url = excluded.github_avatar_url
    `).run(id, github_username, github_name ?? null, github_avatar_url ?? null, Date.now());
    return this.getUser(github_username);
  }

  close() {
    this.db.close();
  }
}
