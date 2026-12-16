// Local always-on worker (replaces the Edge Function cron while the pilot runs on this Mac).
//   npm run worker            fast tick every 60 s + news tick every 60 s, until Ctrl-C
//   npm run worker -- --once  one fast tick and one news tick, then exit (dry run)
// Requires APP_MODE=paper. New entries additionally require PAPER_ENABLED=true (entryGate); exits, reconciliation,
// mail and reports run either way. Prints scrubbed one-line summaries only, never secrets.
import "./env.ts";
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { connect } from "../src/db/postgres.ts";
import { realDeps } from "../src/runtime.ts";
import { tickFast, tickNews } from "../src/worker.ts";
import { scrub } from "../src/config.ts";
import { every } from "../src/loop.ts";

const once = process.argv.includes("--once");
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL missing; run npm run setup:db -- write"); process.exit(1); }
const pg = connect(url, { max: 3 });
const d = realDeps(process.env, pg.db, `local-${randomUUID().slice(0, 8)}`); // throws unless APP_MODE=paper
const LOG = new URL("../logs/", import.meta.url); mkdirSync(LOG, { recursive: true });

const stamp = () => {
  const n = new Date();
  const f = (tz: string) => n.toLocaleString("en-GB", { timeZone: tz, hour12: false, month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return `${f("America/New_York")} ET | ${f("Asia/Kolkata")} IST`;
};
const say = (line: string) => {
  const out = scrub(`${stamp()}  ${line}`, d.cfg);
  console.log(out); appendFileSync(new URL(`worker-${new Date().toISOString().slice(0, 10)}.log`, LOG), out + "\n");
};
const brief = (x: unknown) => JSON.stringify(x ?? null).slice(0, 400);
const job = (name: string, fn: () => Promise<unknown>) => async () => say(`${name.padEnd(4)} ${brief(await fn())}`);
const fail = (name: string) => (e: unknown) => say(`${name.padEnd(4)} ERROR ${String((e as Error)?.message ?? e).slice(0, 300)}`);

say(`worker ${d.owner} start: mode=${d.cfg.APP_MODE}, new entries ${d.cfg.PAPER_ENABLED ? "ENABLED" : "DISABLED (PAPER_ENABLED=false)"}, window ${d.cfg.PILOT_START_ET}..${d.cfg.PILOT_END_ET}${once ? ", single pass" : ""}`);
process.on("unhandledRejection", (e) => fail("bug")(e));

if (once) {
  await job("fast", () => tickFast(d))().catch(fail("fast"));
  await job("news", () => tickNews(d))().catch(fail("news"));
  await pg.end(); process.exit(0);
}

// Keep the Mac from idle-sleeping while this process lives (lid must stay open; see docs/runbook.md).
if (process.platform === "darwin") spawn("caffeinate", ["-is", "-w", String(process.pid)], { stdio: "ignore", detached: true }).unref();

const stop = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => {
  say(`${sig}: finishing the current tick, then stopping`); stop.abort();
  // A tick hung on a dead DB socket never finishes (16 Dec 12:08 ET). Stop anyway after 30 s: reserved orders are
  // recovered on the next start (recoverReserved) and leases expire on their own.
  setTimeout(() => { say(`${sig}: tick still running after 30 s; forcing exit`); process.exit(0); }, 30_000).unref();
});
// A tick stuck for 4 min (hung DB socket) exits non-zero; the npm loop restarts the worker in 15 s with fresh connections.
const restart = (name: string) => (ms: number) => { say(`${name} WATCHDOG: tick running ${Math.round(ms / 1000)} s; restarting worker`); process.exit(3); };
await Promise.all([
  every(60_000, job("fast", () => tickFast(d)), fail("fast"), stop.signal, { maxRunMs: 240_000, onStuck: restart("fast") }),
  every(60_000, job("news", () => tickNews(d)), fail("news"), stop.signal, { maxRunMs: 240_000, onStuck: restart("news") }),
]);
await pg.end();
say("stopped");
