import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../../../.env') });

import { DB } from './db.mjs';

const { DB_PATH = './auth-data/auth.db' } = process.env;

const resolvedDbPath = DB_PATH.startsWith('~')
  ? resolve(process.env.HOME ?? '~', DB_PATH.slice(2))
  : resolve(__dirname, '../../../', DB_PATH);

mkdirSync(dirname(resolvedDbPath), { recursive: true });

const db = new DB(resolvedDbPath);
db.createTables();
db.close();

console.log(`Database initialized at ${resolvedDbPath}`);
