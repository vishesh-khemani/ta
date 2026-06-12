import { randomUUID } from 'crypto';

export class UsersState {
  constructor(db) {
    this.db = db;
  }

  getUser(github_username) {
    return this.db.getUser(github_username);
  }

  upsertUser({ login, name, avatar_url }) {
    if (!login?.trim()) throw Object.assign(new Error('github_username required'), { statusCode: 400 });
    const existing = this.db.getUser(login);
    const id = existing?.id ?? randomUUID();
    return this.db.upsertUser(id, login, name ?? null, avatar_url ?? null);
  }
}
