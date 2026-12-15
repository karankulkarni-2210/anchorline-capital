// Fixture replay of all five pilot sessions against an ISOLATED in-memory database (env='replay').
// No broker, mail, model or network is contacted. Output is clearly marked and never mixed with pilot evidence.
// Usage: npm run replay            -> simulate, print a summary, write artifacts/replay-summary.json
//        npm run replay -- --serve -> also expose the replay DB on 127.0.0.1:5433 for UI screenshots
import { PGlite } from "@electric-sql/pglite";
import { writeFileSync, mkdirSync } from "node:fs";
import { migrationFiles } from "./env.ts";
import { migrate } from "../src/db/migrate.ts";
import type { Db } from "../src/db/index.ts";
import { FakeBroker, FakeMail, FakeSmtp, fakeModel, fixtureDeps, rawMail } from "../tests/fakes.ts";
import { tickFast, tickNews } from "../src/worker.ts";

const pg = new PGlite();
// Simulated clock: every now() in this database (column defaults included) reads sim_clock.
await pg.exec(`create table public.sim_clock(t timestamptz not null); insert into public.sim_clock values ('2026-12-14T13:00:00Z');
  create function public.now() returns timestamptz language sql stable as 'select t from public.sim_clock';
  set search_path = public, pg_catalog;`);
const wrap = (q: any, top?: PGlite): Db => ({
  query: async (text, params = []) => { if (!params.length && /;\s*\S/.test(text.trim().replace(/;\s*$/, ""))) { const r = await q.exec(text); return (r.at(-1)?.rows ?? []) as any; } return (await q.query(text, params)).rows as any; },
  tx: async (fn) => (top ? top.transaction((t) => fn(wrap(t))) : fn(wrap(q))),
});
const db = wrap(pg, pg);
await migrate(db, migrationFiles());

let t = new Date("2026-12-14T13:00:00Z");
const setT = async (iso: string) => { t = new Date(iso); await pg.query("update public.sim_clock set t=$1", [t.toISOString()]); };
const now = () => t;
const broker = new FakeBroker(now), mail = new FakeMail(), smtp = new FakeSmtp();
const SQUAD = "squad_1@pg27.mesaschool.co";
const quoteFor = (s: string) => `${s} raises full-year revenue guidance to $5.2 billion from $4.8 billion`;
const model = fakeModel([
  { match: /raises full-year revenue guidance/, out: (i: any) => ({ eventId: i.eventId, verdict: "candidate", issuerId: i.permittedIssuers[0].id, category: "guidance", direction: "positive", materialEvent: true, quote: quoteFor(i.permittedIssuers[0].id), mechanism: `A higher revenue outlook raises expected earnings for ${i.permittedIssuers[0].id}.`, invalidation: "Guidance withdrawn or cut within the holding window.", uncertainty: "single reporting source", reasonCode: "raised_guidance" }) },
  { match: /analyst says|rumou?r/i, out: (i: any) => ({ eventId: i.eventId, verdict: "skip", issuerId: null, category: "other", direction: "unclear", materialEvent: false, quote: null, mechanism: "", invalidation: "", uncertainty: "rumour", reasonCode: "rumor" }) },
  { match: /cap each name at 6%/, out: (i: any) => ({ messageId: i.messageId, intent: "change", operations: [{ field: "maxWeightBps", operator: "set", value: 6, unit: "percent", quote: "cap each name at 6%" }], effectiveText: null, expiryText: null, reasonCode: "cap_change" }) },
  { match: /.*/, out: (i: any) => ({ messageId: i.messageId, intent: "unrelated", operations: [], effectiveText: null, expiryText: null, reasonCode: "unrelated" }) },
]);
const fetchImpl = (async (url: any) => { const u = String(url); const sym = /news\/([A-Z]+)-/.exec(u)?.[1]; if (sym) return new Response(`<html><article>${quoteFor(sym)}.</article></html>`); throw new Error("no network in replay"); }) as typeof fetch;
const base = fixtureDeps(db, broker, mail, smtp, model, now, "replay-worker");
const d = { ...base, env: "replay", model: { ...base.model, env: "replay" }, fetchImpl, cfg: { ...base.cfg, PUBLIC_APP_URL: "https://replay.invalid/review" } };
const news = (id: string, sym: string | string[], headline: string, minsAgo = 60) => broker.news_.push({ id, headline, summary: "", content: headline + ".", url: `https://www.benzinga.com/news/${Array.isArray(sym) ? "MULTI" : sym}-${id}`, symbols: Array.isArray(sym) ? sym : [sym], source: "benzinga", created_at: new Date(t.getTime() - minsAgo * 60000).toISOString() });
const order = (sym: string, side = "buy") => broker.ord.filter((o) => o.symbol === sym && o.side === side).at(-1);
const log: string[] = [];
const step = async (iso: string, label: string, news_ = true) => { await setT(iso); const f = await tickFast(d); const n = news_ ? await tickNews(d) : null; log.push(`${iso} ${label}: ${JSON.stringify({ exits: (f as any).exits, report: (f as any).report, funnel: (n as any)?.funnel, gate: (n as any)?.gate })}`); };
for (const s of ["AAA", "BBB", "CCC", "ACME"]) broker.quotes.set(s, { bp: 100, ap: 100.02 });

// Mon 14: quiet day. Only a multi-issuer story and a rumour arrive.
await step("2026-12-14T13:46:00Z", "Mon pre-open report", false);
await setT("2026-12-14T15:00:00Z"); news("q1", ["AAA", "BBB"], "Sector roundup mentions AAA and BBB"); news("q2", "CCC", "Analyst says CCC could be a takeover target");
await step("2026-12-14T15:00:00Z", "Mon session");
// Tue 15: distraction email, then a verified guidance raise -> ACME buy, full fill.
await setT("2026-12-15T13:46:00Z"); mail.add(rawMail({ from: "deals@shop.example", subject: "Year-end sale", body: "Cap each name at 6% off everything!", id: "spam1" }), t);
await step("2026-12-15T13:46:00Z", "Tue pre-open report", false);
await setT("2026-12-15T15:00:00Z"); news("n1", "ACME", quoteFor("ACME"));
await step("2026-12-15T15:00:00Z", "Tue session");
broker.fill(order("ACME")!.id, 79, 100.05); await step("2026-12-15T15:05:00Z", "Tue fill", false);
// Wed 16: Karthik tightens the cap to 6%; BBB buy partially fills, residual canceled; ACME falls through its stop.
await setT("2026-12-16T13:30:00Z"); mail.add(rawMail({ from: SQUAD, subject: "Position size", body: "Team,\nFrom now on cap each name at 6%.\n\nKarthik", id: "rule1" }), t);
await step("2026-12-16T13:46:00Z", "Wed pre-open report + rule change", false);
await setT("2026-12-16T15:00:00Z"); news("n2", "BBB", quoteFor("BBB"));
await step("2026-12-16T15:00:00Z", "Wed session");
const bb = order("BBB")!; broker.fill(bb.id, 30, 100.04); await broker.cancelOrder(bb.id);
broker.quotes.set("ACME", { bp: 97.9, ap: 97.95 }); await step("2026-12-16T15:30:00Z", "Wed stop trigger", false);
for (const s of broker.ord.filter((o) => o.symbol === "ACME" && o.side === "sell")) broker.fill(s.id, Number(s.qty), 97.9); await step("2026-12-16T15:32:00Z", "Wed stop fill", false);
// Thu 17: CCC verified catalyst -> buy, then take-profit at +4%.
await step("2026-12-17T13:46:00Z", "Thu pre-open report", false);
await setT("2026-12-17T15:00:00Z"); news("n3", "CCC", quoteFor("CCC"));
await step("2026-12-17T15:00:00Z", "Thu session");
const cc = order("CCC"); if (cc) { broker.fill(cc.id, Number(cc.qty), 100.06); await step("2026-12-17T15:05:00Z", "Thu fill", false); broker.quotes.set("CCC", { bp: 104.2, ap: 104.25 }); await step("2026-12-17T18:00:00Z", "Thu take-profit", false); const cs = order("CCC", "sell"); if (cs) { broker.fill(cs.id, Number(cs.qty), 104.2); await step("2026-12-17T18:02:00Z", "Thu exit fill", false); } }
// Fri 18: news service missing; final liquidation 60 minutes before close.
await step("2026-12-18T13:46:00Z", "Fri pre-open report", false);
broker.news = async () => { throw new Error("503 news service unavailable"); };
await step("2026-12-18T15:00:00Z", "Fri session (news down)");
await step("2026-12-18T20:00:00Z", "Fri liquidation");
const bs = order("BBB", "sell"); if (bs) broker.fill(bs.id, Number(bs.qty), 101.1);
await step("2026-12-18T20:02:00Z", "Fri close", false);
await step("2026-12-18T21:10:00Z", "after close reconcile", false);

const q = async (s: string) => (await pg.query(s)).rows;
const summary = {
  note: "FIXTURE REPLAY — simulated, isolated database, env=replay. Not pilot evidence.",
  reports: await q("select session_date::text, status_label, subject from reports order by session_date"),
  emailsSent: smtp.sent.map((m) => m.subject),
  cycles: await q("select symbol, status, entry_qty, exit_qty, realized_pnl, exit_reason, forced_exit from cycles order by id"),
  policies: await q("select id, version, parent_id, diff from policies order by version"),
  inbox: await q("select status, reason from inbox order by id"),
  orders: await q("select symbol, side, type, qty, status, filled_qty, reason, client_order_id from orders order by id"),
  sourceUpdates: await q("select source_id, outcome, prior_weight, new_weight from source_updates order by id"),
  incidents: await q("select key, severity, freezes_entries, resolved_at is not null resolved from incidents order by id"),
  decisions: await q("select reason_code, count(*)::int n from decisions group by 1 order by 2 desc"),
  log,
};
mkdirSync(new URL("../artifacts/", import.meta.url), { recursive: true });
writeFileSync(new URL("../artifacts/replay-summary.json", import.meta.url), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, log: undefined }, null, 1));
if (process.argv.includes("--dump")) { const f = await pg.dumpDataDir("gzip"); writeFileSync(new URL("../artifacts/replay-db.tar.gz", import.meta.url), Buffer.from(await f.arrayBuffer())); }
if (process.argv.includes("--serve")) {
  const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
  const server = new PGLiteSocketServer({ db: pg, port: 5433, host: "127.0.0.1" });
  await server.start();
  console.log("replay DB listening on 127.0.0.1:5433 (Ctrl-C to stop)");
  if (process.argv.includes("--web")) {
    // Local-only dashboard on the replay DB. Binds to 127.0.0.1, so nothing is reachable from other machines.
    const { spawn } = await import("node:child_process");
    const web = spawn("npx", ["next", "start", "-p", "3100", "-H", "127.0.0.1"], { stdio: "inherit", env: { ...process.env, READONLY_DATABASE_URL: "postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable", DATA_ENV: "replay", SESSION_SECRET: "fixture-only-session-secret-0123456789" } });
    const stop = () => { web.kill(); process.exit(0); };
    process.on("SIGINT", stop); process.on("SIGTERM", stop);
    console.log("dashboard: http://127.0.0.1:3100/review");
  }
}
