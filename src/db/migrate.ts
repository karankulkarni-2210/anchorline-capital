import type { Db } from "./index.ts";

export async function migrate(db: Db, files: { name: string; sql: string }[]): Promise<string[]> {
  await db.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).map((r) => r.name));
  const applied: string[] = [];
  for (const f of files.sort((a, b) => a.name.localeCompare(b.name))) {
    if (done.has(f.name)) continue;
    await db.tx(async (t) => {
      await t.query(f.sql);
      await t.query("insert into schema_migrations(name) values ($1)", [f.name]);
    });
    applied.push(f.name);
  }
  return applied;
}
