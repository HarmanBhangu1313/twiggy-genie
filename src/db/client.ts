import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type Row = Record<string, unknown>;

export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  /** Runs fn in one transaction. Any thrown error rolls everything back. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Real Postgres running in-process. Used for tests and local work. */
export async function createPGliteDb(dir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = dir ? new PGlite(dir) : new PGlite();
  await pg.waitReady;
  return {
    query: async <T>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params)).rows,
    tx: (fn) =>
      pg.transaction((t) =>
        fn({ query: async <T>(sql: string, params?: unknown[]) => (await t.query<T>(sql, params)).rows }),
      ) as ReturnType<typeof fn>,
    close: () => pg.close(),
  };
}

export async function createPgDb(connectionString: string): Promise<Db> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString, max: 5, idleTimeoutMillis: 5_000, connectionTimeoutMillis: 10_000 });
  // An idle client dropped by the server must not crash the process.
  pool.on('error', (error) => console.error('Idle database connection failed', error.message));
  return {
    query: async <T>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as T[],
    async tx(fn) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('BEGIN');
        const result = await fn({
          query: async <T>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows as T[],
        });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch((rollbackError: Error) => { broken = rollbackError; });
        throw error;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

export async function applySchema(db: Db) {
  const sql = await readFile(path.join(process.cwd(), 'src/db/schema.sql'), 'utf8');
  const withoutComments = sql.replace(/--.*$/gm, '');
  await db.tx(async (q) => {
    for (const statement of withoutComments.split(';')) if (statement.trim()) await q.query(statement);
  });
}

const shared = globalThis as unknown as { twiggyDb?: Promise<Db> };

/** Production uses DATABASE_URL (seeded with `npm run db:seed`). Without it, a local database is created and seeded. */
export function getDb(): Promise<Db> {
  shared.twiggyDb ??= open().catch((error) => {
    shared.twiggyDb = undefined;
    throw error;
  });
  return shared.twiggyDb;
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) return createPgDb(url);
  if (process.env.VERCEL) throw new Error('DATABASE_URL is not set');
  const { mkdir } = await import('node:fs/promises');
  const { seed } = await import('./seed');
  await mkdir('.data', { recursive: true });
  const db = await createPGliteDb('.data/pg');
  await applySchema(db);
  await seed(db);
  return db;
}
