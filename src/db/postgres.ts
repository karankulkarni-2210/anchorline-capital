import postgres from "postgres";
import type { Db } from "./index.ts";

function wrap(sql: postgres.Sql | postgres.TransactionSql): Db {
  return {
    query: async (text, params = []) => (await sql.unsafe(text, params as any[])) as any,
    tx: async (fn) => {
      if ("begin" in sql) return (await (sql as postgres.Sql).begin((t) => fn(wrap(t)))) as any;
      return fn(wrap(sql)); // already inside a transaction
    },
  };
}

export function connect(url: string, opts: { max?: number } = {}): { db: Db; end: () => Promise<void> } {
  // prepare:false keeps us compatible with Supavisor transaction pooling.
  const sql = postgres(url, { max: opts.max ?? 3, prepare: false, idle_timeout: 20, connect_timeout: 15, types: { numeric: { to: 1700, from: [1700], serialize: (x: unknown) => String(x), parse: (x: string) => x } } as any });
  return { db: wrap(sql), end: () => sql.end({ timeout: 5 }) };
}
