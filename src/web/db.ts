import "server-only";
import { connect } from "../db/postgres.ts";
import type { Db } from "../db/index.ts";

// The web app holds only the read-only role. It has no broker, model or mail secrets.
// One pool per process: Next bundles each route separately, so a module-level cache would open one pool per route.
const g = globalThis as unknown as { __alWebDb?: Db };

/** Connection-level failures (16 Dec 18:27 UTC: CONNECT_TIMEOUT to the pooler, digest 872251051). Query errors are not retried. */
export function transient(e: any): boolean {
  const code = String(e?.code ?? e?.errno ?? ""), msg = String(e?.message ?? "");
  return /CONNECT_TIMEOUT|CONNECTION_ENDED|CONNECTION_CLOSED|CONNECTION_DESTROYED|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|57P01|57P03|53300/.test(code)
    || /too many connections|Connection terminated|timeout exceeded when trying to connect/i.test(msg);
}

/** Read-only, so a retry has no side effect: up to 3 attempts, 250 ms then 750 ms apart. */
export function retrying(db: Db, waits = [250, 750]): Db {
  const query: Db["query"] = async (text, params) => {
    for (let i = 0; ; i++) {
      try { return await db.query(text, params); }
      catch (e) { if (i >= waits.length || !transient(e)) throw e; await new Promise((r) => setTimeout(r, waits[i])); }
    }
  };
  return { query, tx: db.tx };
}

export function webDb(): Db | null {
  const url = process.env.READONLY_DATABASE_URL;
  if (!url) return null;
  // The fixture replay socket serves one connection at a time. Role limit is 10; each Vercel instance holds its own pool.
  g.__alWebDb ??= retrying(connect(url, { max: process.env.DATA_ENV === "replay" ? 1 : process.env.VERCEL ? 2 : 4 }).db);
  return g.__alWebDb;
}
