import type { Db } from "./db/index.ts";
import { one } from "./db/index.ts";
import type { Config } from "./config.ts";
import type { Alpaca } from "./broker/paper.ts";
import type { ModelCtx } from "./ai/gemini.ts";
import type { MailSource } from "./mail/imap.ts";
import type { Sender, SentChecker } from "./mail/smtp.ts";
import { pollInbox } from "./mail/imap.ts";
import { drainOutbox } from "./mail/smtp.ts";
import { processInbox, ensureBasePolicy, loadPolicy } from "./mail/policy.ts";
import { matchSecurities } from "./mail/securities.ts";
import { freezeReport } from "./mail/report.ts";
import { syncCalendar, loadSessions, sessionAt, pilotSessions, entryCutoff, reportTime, etDateOf, MIN, SOURCE_REFRESH_LEAD_MIN, type Session } from "./jobs/calendar.ts";
import { reconcile } from "./broker/reconcile.ts";
import { resolveUnknown, recoverReserved } from "./broker/dispatch.ts";
import { runExits } from "./broker/exits.ts";
import { fetchNews } from "./feeds/alpaca.ts";
import { fetchSecEvents } from "./feeds/sec.ts";
import { processEvents, storeEvents, revalidateOpenBuys } from "./strategy/pipeline.ts";
import { accrueCosts } from "./accounting/ledger.ts";
import { openIncident, resolveIncident, freezeReasons, beat, audit } from "./incidents.ts";
import { corrId } from "./util.ts";
import { D } from "./money.ts";

export interface Deps { db: Db; env: string; cfg: Config; broker: Alpaca; model: ModelCtx; mail: MailSource; send: Sender; checkSent: SentChecker; now: () => Date; owner: string; fetchImpl?: typeof fetch; }

async function lease(db: Db, name: string, owner: string, seconds: number): Promise<boolean> {
  const r = await db.query(`insert into job_leases(name, owner, expires_at) values ($1,$2, now() + make_interval(secs => $3))
    on conflict (name) do update set owner=excluded.owner, expires_at=excluded.expires_at, heartbeat_at=now() where job_leases.expires_at < now() or job_leases.owner = excluded.owner returning name`, [name, owner, seconds]);
  return r.length > 0;
}
async function release(db: Db, name: string, owner: string) { await db.query("update job_leases set expires_at=now() where name=$1 and owner=$2", [name, owner]); }

/** One logical job => one effect: the job_key row is the idempotency guard. */
export async function onceJob<T>(db: Db, env: string, key: string, kind: string, owner: string, fn: () => Promise<T>): Promise<T | "skipped"> {
  const got = await db.query("insert into job_runs(job_key, kind, status, owner, env, corr) values ($1,$2,'running',$3,$4,$5) on conflict (job_key) do nothing returning id", [key, kind, owner, env, corrId()]);
  if (!got.length) {
    const prior = await one<any>(db, "select status, started_at from job_runs where job_key=$1", [key]);
    if (prior?.status !== "failed") return "skipped";
    await db.query("update job_runs set status='running', attempts=attempts+1, owner=$2, started_at=now(), error=null where job_key=$1 and status='failed'", [key, owner]);
  }
  try { const r = await fn(); await db.query("update job_runs set status='done', finished_at=now(), result=$2 where job_key=$1", [key, JSON.stringify(r ?? null)]); return r; }
  catch (e: any) { await db.query("update job_runs set status='failed', finished_at=now(), error=$2 where job_key=$1", [key, String(e?.message ?? e).slice(0, 500)]); throw e; }
}

export async function entryGate(d: Deps, sessions: Session[], now: Date, policy: { entriesPaused: boolean }): Promise<string[]> {
  const g: string[] = [];
  if (d.cfg.APP_MODE !== "paper" || !d.cfg.PAPER_ENABLED) g.push("paper_not_enabled");
  const s = sessionAt(sessions, now);
  if (!s || s.session_date < d.cfg.PILOT_START_ET || s.session_date > d.cfg.PILOT_END_ET) g.push("outside_pilot_session");
  else if (now >= entryCutoff(s)) g.push("after_entry_cutoff");
  g.push(...(await freezeReasons(d.db, d.env)));
  // Freshness is measured on the database clock on both sides (immune to app clock skew).
  const mail = await one<any>(d.db, "select extract(epoch from now() - last_ok_at) age from mail_cursor where env=$1", [d.env]);
  if (mail?.age == null || Number(mail.age) > 180) g.push("mailbox_stale");
  const pend = await one<any>(d.db, "select count(*) filter (where status='new' and from_addr=$2)::int n, count(*) filter (where status='review')::int r from inbox where env=$1", [d.env, d.cfg.KARTHIK_EMAIL.toLowerCase()]);
  if (pend?.n) g.push("policy_mail_unprocessed");
  if (pend?.r) g.push("policy_review_open");
  if (policy.entriesPaused) g.push("paused_by_policy");
  const hb = await one<any>(d.db, "select extract(epoch from now() - last_ok_at) age from heartbeats where component='broker_sync'");
  if (hb?.age == null || Number(hb.age) > 120) g.push("broker_sync_stale");
  return g;
}

/** Fast loop (every minute): calendar, reconcile, exits, mail, policy, reports, outbox, costs. */
export async function tickFast(d: Deps) {
  const { db, env, cfg } = d;
  const now = d.now();
  if (!(await lease(db, "fast", d.owner, 110))) return { busy: true };
  const log: Record<string, unknown> = {};
  try {
    await ensureBasePolicy(db, env, new Date(cfg.PILOT_START_ET + "T00:00:00Z").toISOString());
    let sessions = await loadSessions(db);
    const fresh = await one<any>(db, "select max(fetched_at) f from sessions");
    if (!sessions.length || now.getTime() - new Date(fresh.f).getTime() > 6 * 3600_000) {
      try { log.calendar = await syncCalendar(db, d.broker, cfg.PILOT_START_ET, cfg.PILOT_END_ET, env); sessions = await loadSessions(db); await resolveIncident(db, env, "calendar_unavailable"); }
      catch (e: any) { await openIncident(db, env, { key: "calendar_unavailable", severity: "critical", dependency: "alpaca", message: String(e?.message ?? e).slice(0, 200), effect: "No orders while calendar is missing; never extrapolated", freezes: true }); }
    }
    const policy = await loadPolicy(db, env, now);
    // Broker first: exits must not depend on mail, model or news.
    let rec: Awaited<ReturnType<typeof reconcile>> | null = null;
    try {
      const stranded = await recoverReserved(db, env, d.broker); if (stranded.sells || stranded.buys) log.stranded = stranded;
      await resolveUnknown(db, env, d.broker);
      rec = await reconcile({ db, env, broker: d.broker, expectedAccountId: cfg.EXPECTED_PAPER_ACCOUNT_ID!, pilotStart: cfg.PILOT_START_ET, pilotEnd: cfg.PILOT_END_ET, maxHoldingSessions: async () => policy.params.maxHoldingSessions, now: () => now });
      const clock = await d.broker.clock();
      const s = sessionAt(sessions, now);
      if (!!s !== !!clock.is_open) await openIncident(db, env, { key: "clock_calendar_mismatch", severity: "warn", dependency: "alpaca", message: `Clock is_open=${clock.is_open} vs calendar ${s ? "open" : "closed"}`, effect: "No orders this pass", nextRetryAt: new Date(now.getTime() + MIN) });
      else { await resolveIncident(db, env, "clock_calendar_mismatch"); if (clock.is_open && s) log.exits = await runExits({ db, env, broker: d.broker, now, session: s, sessions, pilotEnd: cfg.PILOT_END_ET, equity: D(rec.account.equity), capBps: policy.params.maxWeightBps, positions: rec.positions }); }
    } catch (e: any) {
      log.brokerError = String(e?.message ?? e).slice(0, 200);
      await beat(db, "broker_sync", false, { error: log.brokerError });
      if (!/account mismatch/.test(log.brokerError as string)) await openIncident(db, env, { key: "broker_unreachable", severity: "warn", dependency: "alpaca", message: log.brokerError as string, effect: "New entries blocked; exits retried every minute", nextRetryAt: new Date(now.getTime() + MIN) });
    }
    try { log.mail = await pollInbox(db, env, d.mail, cfg.PILOT_START_ET, cfg.KARTHIK_EMAIL); } catch (e: any) { log.mailError = String(e?.message ?? e).slice(0, 200); }
    try { log.policy = await processInbox({ db, env, trusted: cfg.KARTHIK_EMAIL, model: d.model, now, securities: (text) => securitiesFor(d, now, text) }); } catch (e: any) { log.policyError = String(e?.message ?? e).slice(0, 200); }
    const active = await loadPolicy(db, env, now);
    if (rec) {
      const gate = await entryGate(d, sessions, now, active.params);
      log.revalidated = await revalidateOpenBuys(db, env, d.broker, active.params, gate.filter((g) => !["after_entry_cutoff", "outside_pilot_session"].includes(g)), rec.account.equity);
    }
    // Reports: one per pilot session at open-45m; a missed one is sent late and labelled late.
    for (const s of pilotSessions(sessions, cfg.PILOT_START_ET, cfg.PILOT_END_ET)) {
      if (now >= s.close_utc) {
        const had = await one(db, "select 1 from reports where env=$1 and session_date=$2", [env, s.session_date]);
        if (!had) await openIncident(db, env, { key: `report_missed:${s.session_date}`, severity: "warn", dependency: "worker", message: `No pre-open report was sent for session ${s.session_date}`, effect: "Recorded as a missed send; never backfilled" });
        continue;
      }
      if (now >= reportTime(s)) {
        const id = await freezeReport(db, env, s.session_date, now, cfg.KARTHIK_EMAIL, cfg.GMAIL_ADDRESS!.split("@")[1], cfg.PUBLIC_APP_URL ?? null, cfg.PILOT_START_ET, now >= s.open_utc);
        if (id) { log.report = s.session_date; await audit(db, env, "worker", "report_frozen", "reports", id, { session: s.session_date, late: now >= s.open_utc }); }
      }
    }
    try { await drainOutbox(db, env, cfg.GMAIL_ADDRESS!, d.send, d.checkSent); } catch (e: any) { log.outboxError = String(e?.message ?? e).slice(0, 200); }
    // Report watchdog: by open-20m the session's report must be SMTP-accepted; otherwise a visible incident until it is.
    for (const s of pilotSessions(sessions, cfg.PILOT_START_ET, cfg.PILOT_END_ET)) {
      if (now < new Date(s.open_utc.getTime() - REPORT_WATCH_MIN * MIN) || now >= s.close_utc) continue;
      const ok = await one(db, "select 1 from outbox where env=$1 and dedupe_key=$2 and status='accepted'", [env, `report:${s.session_date}`]);
      const key = `report_late:${s.session_date}`;
      if (ok) await resolveIncident(db, env, key);
      else { log.reportLate = s.session_date; await openIncident(db, env, { key, severity: now >= s.open_utc ? "critical" : "warn", dependency: "gmail-smtp", message: `Pre-open report for ${s.session_date} not accepted by SMTP ${now >= s.open_utc ? "before the open" : "by open-20m"}`, effect: "Report will be sent and labelled late as soon as possible; trading is unaffected" }); }
    }
    await accrueCosts(db, env, etDateOf(now), cfg);
    await beat(db, "worker_fast", true, log);
    return log;
  } finally { await release(db, "fast", d.owner); }
}

/** News loop: ingest from 90 min before open through the entry cutoff; process only while entries are allowed. */
export const REPORT_WATCH_MIN = 20;
// Broker asset list, refreshed once per ET day. On failure the list is empty, so a named company goes to review (safe).
let assetCache: { day: string; assets: any[] } | null = null;
async function securitiesFor(d: Deps, now: Date, text: string) {
  const day = etDateOf(now);
  if (assetCache?.day !== day) { try { assetCache = { day, assets: await d.broker.assets() }; } catch { return []; } }
  return matchSecurities(text, assetCache.assets);
}
export async function tickNews(d: Deps, maxEvents = 4) {
  const { db, env, cfg } = d;
  const now = d.now();
  const sessions = await loadSessions(db);
  const s = sessions.find((x) => x.session_date >= cfg.PILOT_START_ET && x.session_date <= cfg.PILOT_END_ET && now >= new Date(x.open_utc.getTime() - SOURCE_REFRESH_LEAD_MIN * MIN) && now < entryCutoff(x));
  if (!s) return { idle: "outside source window" };
  if (!(await lease(db, "news", d.owner, 240))) return { busy: true }; // 35 s checks + 50 s model starts + one worst-case call (15 s fetch, 120 s model)
  const corr = corrId();
  const out: Record<string, unknown> = {};
  try {
    const last = await one<any>(db, "select max(published_at) m from events where env=$1 and kind='news'", [env]);
    const since = new Date(Math.max(now.getTime() - 24 * 3600_000, last?.m ? new Date(last.m).getTime() - 60_000 : 0));
    try { out.news = await storeEvents(db, env, await fetchNews(d.broker, since), corr); await beat(db, "news_feed", true); await resolveIncident(db, env, "news_unavailable"); }
    catch (e: any) { await beat(db, "news_feed", false); await openIncident(db, env, { key: "news_unavailable", severity: "warn", dependency: "alpaca-news", message: String(e?.message ?? e).slice(0, 200), effect: "No new candidates from news; exits continue" }); }
    try { out.sec = await storeEvents(db, env, await fetchSecEvents(cfg.SEC_USER_AGENT!, 3, async (a) => !!(await one(db, "select 1 from events where env=$1 and kind='sec' and external_id=$2", [env, a])), d.fetchImpl), corr); await beat(db, "sec_feed", true); await resolveIncident(db, env, "sec_unavailable"); }
    catch (e: any) { await beat(db, "sec_feed", false); await openIncident(db, env, { key: "sec_unavailable", severity: "warn", dependency: "sec-edgar", message: String(e?.message ?? e).slice(0, 200), effect: "No SEC candidates this pass" }); }
    const policy = await loadPolicy(db, env, now);
    const gate = await entryGate(d, sessions, now, policy.params);
    out.gate = gate;
    if (gate.length) return out; // events stay undecided and are re-evaluated (with age checks) when entries reopen
    const snap = await one<any>(db, "select equity, cash from snapshots where env=$1 order by taken_at desc limit 1", [env]);
    out.funnel = await processEvents({ db, env, broker: d.broker, model: d.model, now, secUa: cfg.SEC_USER_AGENT!, corr, policy: policy.params, policyId: policy.id, account: snap, gate: [], maxEvents, fetchImpl: d.fetchImpl });
    await beat(db, "worker_news", true, out);
    return out;
  } finally { await release(db, "news", d.owner); }
}
