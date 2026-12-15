// Supabase Edge Function: the always-on worker, ticked every minute by pg_cron (no browser, no sleeping host).
import { connect } from "../../../src/db/postgres.ts";
import { realDeps } from "../../../src/runtime.ts";
import { tickFast, tickNews } from "../../../src/worker.ts";
import { scrub } from "../../../src/config.ts";

const env = Deno.env.toObject();
const { db } = connect(env.SUPABASE_DB_URL, { max: 2 });
const owner = crypto.randomUUID();

Deno.serve(async (req) => {
  // Only pg_cron (holding the shared secret) may run a tick. Nothing here is a public write path.
  if (req.headers.get("x-worker-secret") !== env.WORKER_SECRET || !env.WORKER_SECRET) return new Response("forbidden", { status: 403 });
  const job = new URL(req.url).searchParams.get("job") ?? "fast";
  try {
    const d = realDeps(env, db, owner);
    const out = job === "news" ? await tickNews(d) : await tickFast(d);
    return Response.json({ ok: true, job, out });
  } catch (e) {
    return Response.json({ ok: false, job, error: scrub(String((e as Error)?.message ?? e), env as any).slice(0, 300) }, { status: 500 });
  }
});
