import { EVENT_STATE_SQL } from "./funnel.ts";
import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import { D, Decimal } from "../money.ts";
import { sizeBuy } from "../risk/size.ts";
import { sumCosts } from "./costs.ts";
import { effectiveAt } from "../policy/reducer.ts";

export const STARTING_CASH = "100000";
export const VERIFIED_CLOSE_TARGET = 20;
export type Freshness = "fresh" | "stale" | "missing";

export interface Envelope<T> { snapshotId: number | null; asOfUtc: string | null; sessionET: string | null; freshness: Freshness; mode: "pilot" | "replay"; warnings: string[]; data: T; }

const num = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** Everything all three views share: one snapshot, so totals are identical across views. */
export async function core(db: Db, env = "pilot") {
  // Independent reads run together: each one is a round trip to the database host.
  const [snap, first, peak, realized, versions, nowRow] = await Promise.all([
    one<any>(db, "select id, taken_at, session_date::text session_date, equity, cash, last_equity, positions, extract(epoch from now()-taken_at) age from snapshots where env=$1 order by taken_at desc limit 1", [env]),
    one<any>(db, "select equity, taken_at from snapshots where env=$1 order by taken_at asc limit 1", [env]),
    one<any>(db, `select coalesce(max(dd),0) mdd from (select (max(equity) over (order by taken_at) - equity) / nullif(max(equity) over (order by taken_at),0) dd from snapshots where env=$1) x`, [env]),
    one<any>(db, "select coalesce(sum(realized_pnl),0) r, count(*)::int n from cycles where env=$1 and status='closed'", [env]),
    db.query<any>("select id, version, diff, effective_from, expires_at, status from policies where env=$1 order by version", [env]),
    one<any>(db, "select now() t"),
  ]);
  const warnings: string[] = [];
  const freshness: Freshness = !snap ? "missing" : Number(snap.age) > 180 ? "stale" : "fresh";
  if (!snap) warnings.push("No reconciled broker snapshot yet.");
  else if (freshness === "stale") warnings.push(`Last reconciled ${Math.round(Number(snap.age) / 60)} minutes ago; values shown are the last good snapshot.`);
  if (first && !D(first.equity).eq(STARTING_CASH)) warnings.push(`First observed equity ${first.equity} differs from the $100,000 starting cash; the difference is flagged, not counted as return.`);
  const positions = (snap?.positions ?? []) as any[];
  const equity = snap ? D(snap.equity) : null;
  const exposure = positions.map((p) => ({ symbol: p.symbol, qty: String(p.qty), marketValue: String(p.market_value), weight: equity && equity.gt(0) ? D(p.market_value).div(equity).toFixed(6) : null, unrealized: num(p.unrealized_pl), avgEntry: num(p.avg_entry_price), mark: num(p.current_price) }));
  const largest = exposure.slice().sort((a, b) => Number(b.marketValue) - Number(a.marketValue))[0] ?? null;
  const unrealized = positions.reduce((s, p) => s.add(p.unrealized_pl ?? 0), D(0));
  const start = D(STARTING_CASH);
  const dbNow = nowRow.t; // DB clock, same as freshness: the web host's clock never decides which rule is shown
  const pol = effectiveAt(versions.map((v) => ({ ...v, id: Number(v.id) })), new Date(dbNow));
  return {
    env: { snapshotId: snap ? Number(snap.id) : null, asOfUtc: snap ? new Date(snap.taken_at).toISOString() : null, sessionET: snap?.session_date ?? null, freshness, mode: (env === "replay" ? "replay" : "pilot") as "pilot" | "replay", warnings },
    equity: num(snap?.equity), cash: num(snap?.cash), start: STARTING_CASH,
    change: equity ? equity.sub(start).toFixed(2) : null, returnPct: equity ? equity.sub(start).div(start).mul(100).toFixed(2) : null,
    drawdownPct: snap ? D(peak.mdd).mul(100).toFixed(2) : null,
    exposure, largest, invested: positions.reduce((s, p) => s.add(p.market_value ?? 0), D(0)).toFixed(2),
    realized: D(realized.r).toFixed(2), closedCount: realized.n, unrealized: unrealized.toFixed(2),
    policy: pol.params, policyId: pol.appliedIds.at(-1) ?? null,
  };
}

export async function equitySeries(db: Db, env = "pilot") {
  // One point per 5 minutes; gaps stay gaps (no interpolation, no invented history).
  return db.query<any>(`select date_trunc('hour', taken_at) + floor(extract(minute from taken_at)/5)*interval '5 min' t, (array_agg(equity order by taken_at desc))[1] equity
    from snapshots where env=$1 group by 1 order by 1`, [env]);
}

/** Regular-session windows and paper fills (one marker per order and side) for the chart. Real records only. */
export async function chartMarks(db: Db, env = "pilot") {
  const [sessions, marks] = await Promise.all([
    db.query<any>("select session_date::text d, open_utc, close_utc, early_close from sessions where session_date >= (select coalesce(min(taken_at), now())::date - 1 from snapshots where env=$1) and open_utc <= now() + interval '1 day' order by session_date", [env]),
    db.query<any>("select f.cycle_id, f.side, f.symbol, min(f.filled_at) t, sum(f.qty) qty from fills f where f.env=$1 group by f.cycle_id, f.side, f.broker_order_id, f.symbol order by t", [env]),
  ]);
  return { sessions: sessions.map((s) => ({ d: s.d, open: new Date(s.open_utc).toISOString(), close: new Date(s.close_utc).toISOString(), early: !!s.early_close })),
    marks: marks.map((m) => ({ id: m.cycle_id === null ? null : Number(m.cycle_id), side: m.side as string, symbol: m.symbol as string, t: new Date(m.t).toISOString(), qty: String(m.qty) })) };
}

export async function ledger(db: Db, env = "pilot") {
  return db.query<any>(`select c.id, c.symbol, c.status, c.entry_qty, c.exit_qty, c.entry_cost, c.exit_proceeds, c.realized_pnl, c.exit_reason, c.forced_exit, c.settlement,
      c.opened_at, c.closed_at, c.first_fill_session::text first_fill_session, c.deadline_session::text deadline_session, c.source_id, e.title, e.url, e.published_at,
      (select count(*) from fills f where f.cycle_id=c.id and f.side='buy') buy_fills, (select count(*) from fills f where f.cycle_id=c.id and f.side='sell') sell_fills
    from cycles c left join decisions d on d.id=c.decision_id left join events e on e.id=d.event_id where c.env=$1 and c.status <> 'abandoned' order by coalesce(c.opened_at, d.decided_at) desc`, [env]);
}

/** A cycle qualifies only when real paper fills exist on both sides within the window and it ended flat. */
export async function closeCounts(db: Db, env: string, pilotStart: string, pilotEnd: string) {
  const [r, fills, orders, remaining] = await Promise.all([one<any>(db, `select count(*) filter (where status='closed')::int closed,
      count(*) filter (where status='closed' and first_fill_session between $2::date and $3::date and (closed_at at time zone 'America/New_York')::date <= $3::date
        and exists (select 1 from fills f where f.cycle_id=cycles.id and f.side='buy' and not f.orphan) and exists (select 1 from fills f where f.cycle_id=cycles.id and f.side='sell' and not f.orphan))::int verified
    from cycles where env=$1`, [env, pilotStart, pilotEnd]),
    one<any>(db, "select count(*)::int n from fills where env=$1", [env]),
    one<any>(db, "select count(*) filter (where status='filled')::int n from orders where env=$1 and ours", [env]),
    one<any>(db, "select count(*)::int n from sessions where session_date between greatest($1::date, (now() at time zone 'America/New_York')::date) and $2::date and close_utc > now()", [pilotStart, pilotEnd]),
  ]);
  return { fills: fills.n, completedOrders: orders.n, closed: r.closed, verified: r.verified, remainingSessions: remaining.n, perSessionToTarget: remaining.n ? Math.max(0, VERIFIED_CLOSE_TARGET - r.verified) / remaining.n : null };
}

export async function evidence(db: Db, cycleId: number, env = "pilot") {
  const c = await one<any>(db, `select c.*, c.deadline_session::text deadline_session, c.first_fill_session::text first_fill_session, d.reason_code, d.base_score, d.source_weight, d.adjusted_score, d.shadow_score, d.shadow_verdict, d.operands, d.decided_at, d.policy_id,
      e.title, e.url, e.published_at, e.first_seen_at, e.source_id event_source, e.link_status, e.link_checked_at, e.alt_url, p.version policy_version
    from cycles c left join decisions d on d.id=c.decision_id left join events e on e.id=d.event_id left join policies p on p.id=d.policy_id where c.env=$1 and c.id=$2`, [env, cycleId]);
  if (!c) return null;
  const orders = await db.query<any>("select client_order_id, broker_order_id, side, type, qty, limit_price, status, filled_qty, filled_avg_price, submitted_at, reason from orders where env=$1 and cycle_id=$2 order by id", [env, cycleId]);
  const fills = await db.query<any>("select execution_id, broker_order_id, side, qty, price, filled_at from fills where env=$1 and cycle_id=$2 order by filled_at", [env, cycleId]);
  const learned = await one<any>(db, "select outcome, prior_weight, new_weight, wins, losses, confounded, effective_at from source_updates where env=$1 and cycle_id=$2", [env, cycleId]);
  const ev = c.operands?.evidence ?? {};
  return {
    id: Number(c.id), symbol: c.symbol, status: c.status, settlement: c.settlement,
    changed: { title: c.title, url: c.url, altUrl: c.alt_url, linkStatus: c.link_status, linkCheckedAt: c.link_checked_at, publishedAt: c.published_at, firstSeenAt: c.first_seen_at, source: c.event_source, quote: ev.quote ?? null },
    mattered: { mechanism: ev.mechanism ?? null, invalidation: ev.invalidation ?? null, category: ev.category ?? null },
    checks: { decidedAt: c.decided_at, reason: c.reason_code, baseScore: c.base_score, sourceWeight: c.source_weight, adjustedScore: c.adjusted_score, shadowScore: c.shadow_score, shadowVerdict: c.shadow_verdict, spreadBps: ev.spreadBps ?? null, medianDv: ev.medianDv ?? null, policyVersion: c.policy_version, operands: Object.fromEntries(Object.entries(c.operands ?? {}).filter(([k]) => k !== "evidence")) },
    fills: { orders, fills, deadline: c.deadline_session, firstFillSession: c.first_fill_session },
    learned: { realized: c.realized_pnl, exitReason: c.exit_reason, forced: c.forced_exit, update: learned },
  };
}

export async function skipped(db: Db, env = "pilot") {
  const [counts, recent, events, entered] = await Promise.all([
    db.query<any>("select verdict, reason_code, count(*)::int n from decisions where env=$1 and verdict <> 'enter' group by 1,2 order by 3 desc", [env]),
    db.query<any>(`select d.id, d.symbol, d.verdict, d.reason_code, d.adjusted_score, d.shadow_score, d.decided_at, e.title, e.url, e.source_id from decisions d left join events e on e.id=d.event_id where d.env=$1 and d.verdict <> 'enter' order by d.decided_at desc limit 60`, [env]),
    one<any>(db, "select count(*)::int n from events where env=$1", [env]),
    one<any>(db, "select count(*)::int n from decisions where env=$1 and verdict = 'enter'", [env]),
  ]);
  return { counts, recent, eventsSeen: events.n, entered: entered.n };
}

/** Stories that reached the language model, newest first, with the model's recorded reasoning and the rule outcome. */
export async function aiDecisions(db: Db, env = "pilot") {
  const [recent, stats, evidence] = await Promise.all([
    db.query<any>(`select d.id, d.symbol, d.verdict, d.reason_code, d.adjusted_score, d.decided_at, d.operands->'ai' ai, d.operands->'evidence' evidence, e.title, e.url, e.source_id, e.published_at
      from decisions d join events e on e.id=d.event_id where d.env=$1 and (d.model_call_id is not null or d.reason_code like 'evidence\_%') order by d.decided_at desc limit 12`, [env]),
    one<any>(db, `select count(*) filter (where model_call_id is not null)::int analysed, count(*) filter (where verdict='enter')::int entered,
      count(*) filter (where model_call_id is not null and decided_at > now() - interval '24 hours')::int analysed24 from decisions where env=$1`, [env]),
    db.query<any>("select status, count(*)::int n from evidence_documents where env=$1 group by 1 order by 2 desc", [env]),
  ]);
  return { recent, ...stats, evidence };
}

/** Every stored event in exactly one state, with the oldest still waiting; plus the next report's schedule. */
export async function pipelineHealth(db: Db, env = "pilot") {
  const [states, totals, next, invalid] = await Promise.all([
    db.query<any>(`select ${EVENT_STATE_SQL} state, count(*)::int n, min(e.first_seen_at) oldest_seen from events e left join decisions d on d.event_id=e.id and d.env=e.env where e.env=$1 group by 1 order by 2 desc`, [env]),
    one<any>(db, "select count(*)::int events, count(*) filter (where published_at > now()-interval '24 hours')::int fresh from events where env=$1", [env]),
    one<any>(db, `select s.session_date::text session_date, s.open_utc, s.open_utc - interval '45 minutes' send_at from sessions s
      where s.close_utc > now() and not exists (select 1 from reports r join outbox o on o.report_id=r.id where r.env=$1 and r.session_date=s.session_date and o.status='accepted') order by s.session_date limit 1`, [env]),
    db.query<any>("select reason_code, count(*)::int n from decisions where env=$1 and reason_code like 'invalid_model_output%' group by 1 order by 2 desc", [env]),
  ]);
  return { states, events: totals.events, fresh: totals.fresh, residual: totals.events - states.reduce((a: number, r: any) => a + r.n, 0), nextReport: next, modelInvalid: invalid };
}

export async function sourceHistory(db: Db, env = "pilot") {
  const sources = await db.query<any>("select id, label, kind, weight, wins, losses, ties, version, updated_at from sources order by id");
  const updates = await db.query<any>("select su.*, c.symbol from source_updates su join cycles c on c.id=su.cycle_id where su.env=$1 order by su.effective_at desc", [env]);
  return { sources, updates };
}

/** Each rule change, its first affected decision, and the old vs new sizing on that identical snapshot. */
export async function policyChanges(db: Db, env = "pilot") {
  const pols = await db.query<any>("select p.id, p.version, p.parent_id, p.diff, p.effective_from, p.expires_at, p.status, p.received_at, i.status inbox_status from policies p left join inbox i on i.id=p.source_inbox_id where p.env=$1 order by p.version", [env]);
  const inbox = await db.query<any>("select status, count(*)::int n from inbox where env=$1 group by 1", [env]);
  const out = [];
  for (const p of pols) {
    const first = p.version > 1 ? await one<any>(db, "select id, symbol, verdict, reason_code, operands, decided_at from decisions where env=$1 and policy_id=$2 and operands ? 'E' order by decided_at limit 1", [env, p.id]) : null;
    let comparison = null;
    if (first && p.parent_id) {
      // Pilot policy v1 was stored double-encoded on 15 Dec (pre-window dry pass); policies are immutable, so decode on read.
      const parent = await one<any>(db, "select case when jsonb_typeof(params)='string' then (params #>> '{}')::jsonb else params end params from policies where id=$1", [p.parent_id]);
      const o = first.operands, args = { equity: o.E, cash: o.C, reservations: o.R, feeCushion: o.F, policyMinCash: 0, heldQty: 0, conservativeMark: 0, outstandingBuyValue: o.V ?? 0, buyLimit: o.buyLimit };
      comparison = { decisionId: Number(first.id), symbol: first.symbol, oldQty: sizeBuy({ ...args, policyMinCash: parent.params.minCashUsd, activeCapBps: parent.params.maxWeightBps }).qty, newQty: sizeBuy({ ...args, policyMinCash: (await one<any>(db, "select params from policies where id=$1", [p.id])).params.minCashUsd, activeCapBps: (await one<any>(db, "select params from policies where id=$1", [p.id])).params.maxWeightBps }).qty };
    }
    out.push({ id: Number(p.id), version: p.version, parentId: p.parent_id ? Number(p.parent_id) : null, diff: p.diff, effectiveFrom: p.effective_from, expiresAt: p.expires_at, status: p.status, receivedAt: p.received_at, inboxStatus: p.inbox_status, comparison });
  }
  return { policies: out, inbox };
}

export async function costs(db: Db, env = "pilot") {
  const rows = await db.query<any>("select et_date::text et_date, category, item, units, unit, amount_usd, status, rate_source, evidence from costs where env=$1 order by et_date desc, category", [env]);
  const byDate = new Map<string, any[]>();
  for (const r of rows) byDate.set(r.et_date, [...(byDate.get(r.et_date) ?? []), r]);
  return [...byDate].map(([date, lines]) => ({ date, lines, ...sumCosts(lines.map((l) => ({ category: l.category, item: l.item, amount_usd: l.amount_usd, status: l.status }))) }));
}

export async function reports(db: Db, env = "pilot") {
  return db.query<any>("select r.session_date::text session_date, r.status_label, r.subject, r.frozen_at, o.status send_status, o.accepted_at, o.attempts, s.open_utc - interval '45 minutes' due_at, o.accepted_at > s.open_utc - interval '45 minutes' + interval '5 minutes' late from reports r left join outbox o on o.report_id=r.id left join sessions s on s.session_date=r.session_date where r.env=$1 order by r.session_date desc", [env]);
}

export async function health(db: Db, env = "pilot") {
  const [beats, incidents, exits] = await Promise.all([
    db.query<any>("select component, last_ok_at, last_attempt_at, extract(epoch from now()-last_ok_at) age from heartbeats order by component"),
    db.query<any>("select id, key, severity, dependency, message, effect, freezes_entries, last_good_at, next_retry_at, opened_at, recovery from incidents where env=$1 and resolved_at is null order by freezes_entries desc, severity desc, opened_at", [env]),
    db.query<any>("select id, symbol, entry_qty - exit_qty qty, deadline_session::text deadline from cycles where env=$1 and status in ('open','reducing') order by deadline_session", [env]),
  ]);
  return { beats, incidents, exits, frozen: incidents.filter((i) => i.freezes_entries) };
}

export function familyShare(c: Awaited<ReturnType<typeof core>>, configured?: string) {
  const w = configured ? D(configured) : D(1).div(14);
  const valid = w.gt(0) && w.lte(1);
  const weight = valid ? w : D(1).div(14);
  const at = (v: string | null) => (v === null ? null : D(v).mul(weight).toFixed(2));
  return { weight: weight.toFixed(6), illustrative: !configured || !valid, start: at(c.start), current: at(c.equity), change: at(c.change), returnPct: c.returnPct, cash: at(c.cash), invested: at(c.invested) };
}
export { Decimal };
