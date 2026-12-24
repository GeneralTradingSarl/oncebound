// The ledger in the SQLite database your shop already writes to, through `node:sqlite` or `better-sqlite3`.

import type { Entry, Store } from './store.ts';

export interface SqliteDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): { get(...values: any[]): unknown; run(...values: any[]): unknown };
}

const ASYNC_ACTION = 'An action kept by sqliteStore must be synchronous: a promise would let other requests write in the '
  + 'middle of its transaction. Use postgresStore, or `outside` for an action that calls another service.';

// `tx` is the database itself: SQLite's transaction belongs to the connection.
export function sqliteStore<Database extends SqliteDatabase>(db: Database): Store<Database> {
  db.exec(`CREATE TABLE IF NOT EXISTS once_calls (
    key TEXT PRIMARY KEY, entry TEXT NOT NULL, at INTEGER NOT NULL
  ) STRICT`);
  const read = db.prepare('SELECT entry FROM once_calls WHERE key = ?');
  const keep = db.prepare(`INSERT INTO once_calls (key, entry, at) VALUES (?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET entry = excluded.entry`);
  return {
    async atomically(key, work) {
      // IMMEDIATE takes the write lock before the read, so two processes on one file can't both find the key unused.
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = read.get(key) as { entry: string } | undefined;
        const entry = work(db, row && JSON.parse(row.entry) as Entry);
        if (entry instanceof Promise) {
          entry.catch(() => {});
          throw new TypeError(ASYNC_ACTION);
        }
        keep.run(key, JSON.stringify(entry), Date.now());
        db.exec('COMMIT');
        return entry;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
