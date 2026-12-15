import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import type { Db } from "../src/db/index.ts";
import { migrate } from "../src/db/migrate.ts";

function wrap(pg: { query: PGlite["query"]; exec: PGlite["exec"] }, top?: PGlite): Db {
  return {
    query: async (text, params = []) => {
      if (!params.length && /;\s*\S/.test(text.trim().replace(/;\s*$/, ""))) { const r = await pg.exec(text); return (r.at(-1)?.rows ?? []) as any; }
      return (await pg.query(text, params as any[])).rows as any;
    },
    tx: async (fn) => (top ? top.transaction((t) => fn(wrap(t as any))) : fn(wrap(pg))),
  };
}

/** Isolated in-memory Postgres with the real migrations. No network. */
export async function testDb(): Promise<Db> {
  const pg = new PGlite();
  const db = wrap(pg, pg);
  const dir = new URL("../db/migrations/", import.meta.url);
  await migrate(db, readdirSync(dir).filter((f) => f.endsWith(".sql")).map((name) => ({ name, sql: readFileSync(new URL(name, dir), "utf8") })));
  return db;
}
