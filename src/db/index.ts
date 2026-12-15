// Minimal DB interface shared by the edge worker (postgres.js), Next.js (postgres.js, read-only) and tests (PGlite).
export interface Db {
  query<T = Record<string, any>>(text: string, params?: unknown[]): Promise<T[]>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

export async function one<T = Record<string, any>>(db: Db, text: string, params?: unknown[]): Promise<T | undefined> {
  return (await db.query<T>(text, params))[0];
}
