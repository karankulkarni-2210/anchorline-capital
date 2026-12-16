import "server-only";
import { connect } from "../db/postgres.ts";
import type { Db } from "../db/index.ts";

// The web app holds only the read-only role. It has no broker, model or mail secrets.
// One pool per process: Next bundles each route separately, so a module-level cache would open one pool per route.
const g = globalThis as unknown as { __alWebDb?: Db };
export function webDb(): Db | null {
  const url = process.env.READONLY_DATABASE_URL;
  if (!url) return null;
  // The fixture replay socket serves one connection at a time.
  g.__alWebDb ??= connect(url, { max: process.env.DATA_ENV === "replay" ? 1 : process.env.VERCEL ? 2 : 4 } /* role limit is 10 (raised 16 Dec: the pooler held all 5); each Vercel instance holds its own pool */).db;
  return g.__alWebDb;
}
