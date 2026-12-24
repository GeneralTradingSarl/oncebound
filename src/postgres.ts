// The ledger in the Postgres database your shop already writes to, through `pg`. Any number of servers may share it.

import type { Entry, Store } from './store.ts';

export interface PostgresClient {
  query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>;
}

export interface PostgresPool<Client extends PostgresClient> extends PostgresClient {
  connect(): Promise<Client & { release(destroy?: boolean): void }>;
}

// Run it once, with your migrations.
export const POSTGRES_TABLE = `CREATE TABLE IF NOT EXISTS once_calls (
  key text PRIMARY KEY, entry json NOT NULL, at timestamptz NOT NULL DEFAULT now()
)`;

// `tx` is the client the transaction runs on: what an action writes through another one is not part of it.
export function postgresStore<Client extends PostgresClient>(pool: PostgresPool<Client>): Store<Client> {
  return {
    async atomically(key, work) {
      const client = await pool.connect();
      let broken = false;
      try {
        // READ COMMITTED, so the read after the lock sees what the holder of the lock before it committed.
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        // A key with no row yet has nothing to lock, so the lock is on the key itself. It ends with the transaction.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
        const { rows } = await client.query('SELECT entry FROM once_calls WHERE key = $1', [key]);
        const entry = await work(client, rows[0]?.entry as Entry | undefined);
        await client.query(`INSERT INTO once_calls (key, entry) VALUES ($1, $2)
          ON CONFLICT (key) DO UPDATE SET entry = excluded.entry`, [key, JSON.stringify(entry)]);
        await client.query('COMMIT');
        return entry;
      } catch (error) {
        // A connection that can't roll back is closed, which rolls back too, and never goes back to the pool.
        await client.query('ROLLBACK').catch(() => { broken = true; });
        throw error;
      } finally {
        client.release(broken);
      }
    },
  };
}
