import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import type { Alpaca } from "../broker/paper.ts";
import type { RawEvent } from "../feeds/alpaca.ts";
import { canonicalUrl } from "../feeds/verify.ts";
import { resolveOriginal, EVIDENCE_VERSION } from "../feeds/evidence.ts";
import { callModel, ModelUnavailable, type ModelCtx } from "../ai/gemini.ts";
import { originOf } from "../feeds/alpaca.ts";
import { newsRoute } from "./route.ts";
import { annualRevenue, contractMaterial, type Revenue } from "../feeds/financials.ts";
import { NEWS_SYSTEM, NEWS_JSON_SCHEMA, NewsOut, PROMPT_VERSION, grounded } from "../ai/schemas.ts";
import { score } from "./score.ts";
import { sizeBuy } from "../risk/size.ts";
import { submit } from "../broker/dispatch.ts";
import { D, tickUp } from "../money.ts";
import { sha256 } from "../util.ts";
import { openIncident, resolveIncident, audit } from "../incidents.ts";
import type { PolicyParams } from "../policy/reducer.ts";

export const UNIVERSE_VERSION = "universe-v1";
/** Events examined per pass: cheap checks only; model calls stay capped by maxEvents. */
export const PASS_LIMIT = 120;
/** Alternate oldest-first-seen and newest-published, deterministic. */
export function fairOrder<T extends { ev: any }>(xs: T[]): T[] {
  const old = [...xs].sort((a, b) => +new Date(a.ev.first_seen_at) - +new Date(b.ev.first_seen_at) || a.ev.id - b.ev.id);
  const out: T[] = [], seen = new Set<T>();
  for (let i = 0, j = xs.length - 1; out.length < xs.length; i++, j--) {
    for (const x of [old[i], xs[xs.length - 1 - j]]) if (x && !seen.has(x)) { seen.add(x); out.push(x); }
  }
  return out;
}
export const MAX_AGE_H = 24, MAX_SPREAD_BPS = 35, MIN_MEDIAN_DV = 20_000_000, MIN_PRICE = 5, QUOTE_MAX_AGE_S = 30, FEE_CUSHION = 1, LIMIT_BUFFER = "0.001";
const NOT_COMMON = /\b(ETF|ETN|Fund|Trust|Warrant|Warrants|Units?|Rights?|Notes?|Preferred|Depositary|SPAC|Acquisition Corp)\b/i;

export async function storeEvents(db: Db, env: string, evs: RawEvent[], corr: string): Promise<number> {
  let n = 0;
  for (const e of evs) {
    await db.query("insert into sources(id,label,kind) values ($1,$2,$3) on conflict do nothing", [e.sourceId, e.sourceId, e.kind === "sec" ? "primary" : "reporting"]);
    const canon = canonicalUrl(e.url);
    const fp = `${e.symbols.slice().sort().join(",")}:${e.publishedAt.toISOString().slice(0, 10)}:${e.title.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter((w) => w.length > 3).slice(0, 8).join(" ")}`;
    const r = await db.query(`insert into events(env, kind, external_id, source_id, distributor, url, canonical_url, title, symbols, excerpt, content_hash, fingerprint, published_at, raw, corr)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict do nothing returning id`,
      [env, e.kind, e.externalId, e.sourceId, e.distributor, e.url, canon, e.title.slice(0, 500), e.symbols, e.text, await sha256(e.text), fp, e.publishedAt.toISOString(), JSON.stringify(e.raw), corr]);
    n += r.length;
  }
  return n;
}

export interface EntryCtx {
  db: Db; env: string; broker: Alpaca; model: ModelCtx; now: Date; secUa: string; corr: string;
  policy: PolicyParams; policyId: number; account: { equity: string; cash: string };
  gate: string[];                    // reasons entries are blocked right now (empty = open)
  maxEvents: number; fetchImpl?: typeof fetch; resolve?: typeof resolveOriginal; revenue?: typeof annualRevenue;
}

async function decide(db: Db, env: string, ev: any, symbol: string | null, verdict: "enter" | "skip" | "veto", reason: string, extra: Record<string, unknown> = {}) {
  const r = await one<{ id: number }>(db, `insert into decisions(env, event_id, symbol, verdict, reason_code, base_score, source_weight, adjusted_score, shadow_score, shadow_verdict, policy_id, model_call_id, operands, alternatives, corr)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict (env, event_id, symbol) do nothing returning id`,
    [env, ev.id, symbol, verdict, reason, extra.base ?? null, extra.weight ?? null, extra.adjusted ?? null, extra.shadow ?? null, extra.shadowVerdict ?? null, extra.policyId ?? null, extra.modelCallId ?? null, JSON.stringify(extra.operands ?? {}), JSON.stringify(extra.alternatives ?? []), ev.corr]);
  return r?.id ?? null;
}

/** Funnel: dedupe -> age -> issuer -> asset -> model -> grounding -> link -> liquidity -> quote -> score -> size -> reserve -> dispatch. */
export async function processEvents(c: EntryCtx) {
  const { db, env } = c;
  const funnel: Record<string, number> = {};
  const bump = (k: string) => (funnel[k] = (funnel[k] ?? 0) + 1);
  // Stale events are recorded as skips in one statement, so they never crowd fresh ones out of the bounded pass.
  const staleCut = new Date(c.now.getTime() - MAX_AGE_H * 3600_000);
  const stale = await db.query<any>(`insert into decisions(env, event_id, symbol, verdict, reason_code, operands, alternatives, corr)
    select e.env, e.id, null, 'skip', 'stale_over_24h', '{}'::jsonb, '[]'::jsonb, e.corr from events e
    where e.env=$1 and e.published_at < $2 and not exists (select 1 from decisions d where d.event_id=e.id)
    on conflict (env, event_id, symbol) do nothing returning id`, [env, staleCut]);
  if (stale.length) funnel.stale = stale.length;
  // Fair intake: half the pass reads the newest stories, half the longest-waiting (16 Dec: newest-first starved old ones).
  const pending = await db.query<any>(`select * from (
      (select e.* from events e where e.env=$1 and not exists (select 1 from decisions d where d.event_id=e.id) order by e.published_at desc limit $2)
      union (select e.* from events e where e.env=$1 and not exists (select 1 from decisions d where d.event_id=e.id) order by e.first_seen_at asc, e.id asc limit $2)) p
    order by p.published_at desc`, [env, PASS_LIMIT / 2]).then((rows) => fairOrder(rows.map((ev) => ({ ev }))).map((x) => x.ev));
  const eligible: { ev: any; symbol: string; asset: any; ageH: number }[] = [];
  let modelCalls = 0;
  const wallStart = Date.now();
  for (const ev of pending) {
    // Keep each pass inside its 180 s lease: after 45 s no new model calls (cheap rejections continue), after 80 s stop.
    if (Date.now() - wallStart > 35_000) { bump("pass_time_budget"); break; } // cheap checks; the model phase below has its own budget
    // Origin is derived from the article URL at decision time, so events stored before origin tracking (16 Dec, before
    // 11:25 ET) are judged by their real publisher. The stored event row is never rewritten.
    if (ev.kind === "news") { const origin = originOf(ev.url, String(ev.source_id).replace(/^alpaca:/, "")); if (origin !== ev.source_id) { ev.source_id = origin; await db.query("insert into sources(id, label, kind) values ($1,$1,'reporting') on conflict do nothing", [origin]); } }
    const ageH = (c.now.getTime() - new Date(ev.published_at).getTime()) / 3600_000;
    const dupe = await one(db, "select 1 from events where env=$1 and fingerprint=$2 and id<$3", [env, ev.fingerprint, ev.id]);
    if (dupe) { bump("duplicate"); await decide(db, env, ev, null, "skip", "duplicate_event"); continue; }
    if (ageH < -0.05) { bump("future"); await decide(db, env, ev, null, "skip", "future_timestamp"); continue; }
    if (ageH > MAX_AGE_H) { bump("stale"); await decide(db, env, ev, null, "skip", "stale_over_24h"); continue; }
    if (ev.symbols.length !== 1) { bump("ambiguous_issuer"); await decide(db, env, ev, null, "skip", ev.symbols.length ? "multiple_issuers" : "no_issuer"); continue; }
    const symbol = ev.symbols[0];
    if (!c.policy.allowedSources.includes(ev.source_id)) { bump("source_not_allowed"); await decide(db, env, ev, symbol, "skip", "source_not_allowed", { policyId: c.policyId }); continue; }
    if (c.policy.excludedSymbols.includes(symbol)) { bump("excluded"); await decide(db, env, ev, symbol, "skip", "symbol_excluded_by_policy", { policyId: c.policyId }); continue; }
    if (c.policy.excludedSectors.length) { bump("sector_unknown"); await decide(db, env, ev, symbol, "skip", "sector_exclusion_active_sector_unverified", { policyId: c.policyId }); continue; }
    const held = await one(db, "select 1 from cycles where env=$1 and symbol=$2 and status in ('pending','open','reducing')", [env, symbol]);
    if (held) { bump("already_held"); await decide(db, env, ev, symbol, "skip", "no_pyramiding"); continue; }
    const asset = await c.broker.asset(symbol);
    if (!asset || !asset.tradable || asset.status !== "active" || asset.class !== "us_equity" || /OTC/i.test(asset.exchange) || NOT_COMMON.test(asset.name ?? "")) { bump("not_universe"); await decide(db, env, ev, symbol, "skip", "outside_universe", { operands: { universe: UNIVERSE_VERSION, exchange: asset?.exchange, name: asset?.name } }); continue; }
    // Bounded model spend per pass. Model-eligible events wait undecided (newest first next pass) while cheap
    // deterministic rejections keep being decided, so one pass never stalls the queue (16 Dec: 390 events waited).
    eligible.push({ ev, symbol, asset, ageH });
  }
  // Model phase: slots alternate longest-waiting and newest, so no eligible story waits indefinitely.
  for (const { ev, symbol, asset, ageH } of fairOrder(eligible)) {
    // Worst case after the last start: fetch 15 s + model 4 x 30 s + bars/quote, so the pass ends inside the 240 s lease.
    if (modelCalls >= c.maxEvents || Date.now() - wallStart > 50_000) { bump("awaiting_model_budget"); continue; }
    // Evidence first: the original document is retrieved and verified before the model reads anything. Discovery text
    // (the aggregator summary) is never shown to the model as evidence.
    const doc = await (c.resolve ?? resolveOriginal)(ev.url, symbol, asset.name ?? null, c.secUa, c.fetchImpl);
    const docRow = await one<{ id: number }>(db, `insert into evidence_documents(env, event_id, status, reason, discovery_url, final_url, canonical_url, publisher, title, content_hash, passages, version, corr)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`, [env, ev.id, doc.status, doc.reason, doc.discoveryUrl, doc.finalUrl, doc.canonicalUrl, doc.publisher, doc.title, doc.contentHash, JSON.stringify(doc.passages), EVIDENCE_VERSION, ev.corr]);
    const verified = doc.status.startsWith("verified");
    if (!verified) await db.query("update events set link_status='failed', link_checked_at=now() where id=$1", [ev.id]);
    const evid = { documentId: docRow!.id, status: doc.status, reason: doc.reason, url: doc.finalUrl ?? doc.discoveryUrl };
    if (!verified) { bump("evidence_unverified"); await decide(db, env, ev, symbol, "skip", `evidence_${doc.status}`, { operands: { evidence: evid } }); continue; }
    let res;
    try {
      modelCalls++;
      res = await callModel(c.model, "news", PROMPT_VERSION.news, NEWS_SYSTEM, { eventId: String(ev.id), publishedAt: ev.published_at, permittedIssuers: [{ id: symbol, name: asset.name }], passages: doc.passages.map(({ id, text }) => ({ id, text })) }, NEWS_JSON_SCHEMA, NewsOut);
      await resolveIncident(db, env, "model_unavailable");
    } catch (e) {
      if (e instanceof ModelUnavailable) { await openIncident(db, env, { key: "model_unavailable", severity: "warn", dependency: "gemini", message: e.message, effect: "Unverified news skipped; no new entries from news; exits and reports continue", nextRetryAt: new Date(Date.now() + 120000) }); bump("model_unavailable"); break; }
      throw e;
    }
    const out = res.output;
    if (!out) { bump("invalid_model_output"); await decide(db, env, ev, symbol, "skip", `invalid_model_output:${res.error ?? "UNKNOWN"}`.slice(0, 80), { modelCallId: res.callId }); continue; }
    // The model's reasoning is kept on the decision itself (news-derived text only), so the read-only dashboard can show
    // AI evidence for every analysed story without reading model_calls, which also holds mail-derived policy calls.
    const cut = (x: string | null) => (x === null ? null : String(x).slice(0, 400));
    const ai = { verdict: out.verdict, category: out.category, direction: out.direction, material: out.materialEvent, quote: cut(out.quote), mechanism: cut(out.mechanism), invalidation: cut(out.invalidation), uncertainty: cut(out.uncertainty), reasonCode: out.reasonCode, promptVersion: PROMPT_VERSION.news, model: c.model.model ?? null };
    let contract: (ReturnType<typeof contractMaterial> & { revenue?: Revenue | null; error?: string }) | undefined;
    if (out.category === "contract" && out.materialEvent && out.direction === "positive" && out.quote) {
      let revenue: Revenue | null = null, error: string | undefined;
      try { revenue = await (c.revenue ?? annualRevenue)(symbol, c.now, c.secUa, c.fetchImpl); await resolveIncident(db, env, "sec_financials"); }
      catch (e: any) {
        error = String(e?.message ?? e).slice(0, 160);
        await openIncident(db, env, { key: "sec_financials", severity: "warn", dependency: "sec", message: `Annual revenue lookup failed: ${error}`, effect: "Contract stories skipped as unverified; other entries and exits continue" });
      }
      const cited = out.passageIds.map((id) => doc.passages.find((p) => p.id === id)?.text ?? "").join(" ");
      contract = { ...contractMaterial(cited, revenue), revenue, error };
    }
    const r = newsRoute(out, symbol, doc.passages, contract);
    // Shown evidence is cut from the verified document by passage ID; the model's own words stay under `ai`.
    const evidence = { ...evid, passageIds: out.passageIds, passages: r.evidence.map(({ id, text, start }) => ({ id, text, start })) };
    const m = { modelCallId: res.callId, policyId: c.policyId, operands: { ai, evidence, ...(contract ? { contract: JSON.parse(JSON.stringify(contract)) } : {}) } };
    if (r.route !== "proceed") {
      bump(r.reason.startsWith("model:") ? "model_skip" : r.reason.startsWith("direction_") ? "not_positive" : r.reason === "quote_not_in_source" ? "ungrounded" : "not_material");
      await decide(db, env, ev, symbol, r.route, r.reason, m); continue;
    }
    // Corroboration (score.ts) counts only stories that passed every evidence check: verified, grounded, positive, material.
    await db.query("update events set link_status='ok', link_checked_at=now() where id=$1", [ev.id]);
    const material = r.material;
    const link = { finalUrl: doc.finalUrl };
    // Liquidity: median dollar volume of the prior 20 completed sessions.
    const start = new Date(c.now.getTime() - 40 * 86400_000).toISOString().slice(0, 10);
    const bars = (await c.broker.dailyBars(symbol, start, new Date(c.now.getTime() - 86400_000).toISOString().slice(0, 10))).slice(-20);
    const dvs = bars.map((b: any) => b.c * b.v).sort((a: number, b: number) => a - b);
    const medianDv = dvs.length >= 15 ? dvs[Math.floor(dvs.length / 2)] : 0;
    if (medianDv < MIN_MEDIAN_DV) { bump("illiquid"); await decide(db, env, ev, symbol, "skip", dvs.length < 15 ? "volume_history_insufficient" : "median_dollar_volume_below_20m", { ...m, operands: { ai, evidence, medianDv, sessions: dvs.length } }); continue; }
    const q = await c.broker.latestQuote(symbol);
    const qAge = q ? (c.now.getTime() - new Date(q.t).getTime()) / 1000 : Infinity;
    const bid = D(q?.bp ?? 0), ask = D(q?.ap ?? 0);
    if (!q || bid.lte(0) || ask.lte(0) || ask.lt(bid) || qAge > QUOTE_MAX_AGE_S) { bump("bad_quote"); await decide(db, env, ev, symbol, "veto", qAge > QUOTE_MAX_AGE_S ? "stale_quote" : "no_two_sided_quote", { ...m, operands: { ai, evidence, bid: bid.toString(), ask: ask.toString(), ageS: qAge } }); continue; }
    const spreadBps = ask.sub(bid).div(ask.add(bid).div(2)).mul(10000);
    if (spreadBps.gt(MAX_SPREAD_BPS) || ask.lt(MIN_PRICE)) { bump("spread_or_price"); await decide(db, env, ev, symbol, "skip", ask.lt(MIN_PRICE) ? "price_below_5" : "spread_over_35bps", { ...m, operands: { ai, evidence, spreadBps: spreadBps.toFixed(2), bid: bid.toString(), ask: ask.toString() } }); continue; }
    const corro = await one(db, `select 1 from events e2 where e2.env=$1 and $2 = any(e2.symbols) and e2.source_id <> $3 and e2.id <> $4 and e2.published_at > $5::timestamptz - interval '24 hours' and e2.link_status='ok'`, [env, symbol, ev.source_id, ev.id, ev.published_at]);
    const src = await one<any>(db, "select weight from sources where id=$1", [ev.source_id]);
    const s = score({ materialEvent: material, primary: ev.kind === "sec", accountableReporting: ev.kind === "news", ageHours: ageH, corroborated: !!corro, sourceWeight: src.weight });
    const scored = { ...m, base: s.base, weight: src.weight, adjusted: s.adjusted.toString(), shadow: s.shadow.toString(), shadowVerdict: s.shadowVerdict };
    if (s.verdict !== "enter") { bump("score_below_75"); await decide(db, env, ev, symbol, "skip", "score_below_75", scored); continue; }
    if (c.gate.length) { bump("gate_closed"); await decide(db, env, ev, symbol, "veto", `entries_blocked:${c.gate[0]}`.slice(0, 80), scored); continue; }
    const placed = await reserveAndOrder(c, ev, symbol, ask, scored, { quote: r.evidence.map((p) => p.text).join(" "), passageIds: out.passageIds, passages: evidence.passages, documentId: evid.documentId, evidenceStatus: doc.status, status: doc.status, url: evid.url, mechanism: out.mechanism, invalidation: out.invalidation, category: out.category, spreadBps: spreadBps.toFixed(2), medianDv, link: link.finalUrl });
    bump(placed ? "ordered" : "sizing_veto");
  }
  return funnel;
}

/** One serialized transaction: re-read policy-dependent state, size, persist decision+cycle+reservation+order, then dispatch. */
async function reserveAndOrder(c: EntryCtx, ev: any, symbol: string, ask: any, scored: Record<string, any>, evidence: Record<string, unknown>) {
  const { db, env } = c;
  const limit = tickUp(D(ask).mul(D(1).add(LIMIT_BUFFER)));
  const orderId = await db.tx(async (t) => {
    await t.query("select pg_advisory_xact_lock(424242)");
    const live = await one<any>(t, "select count(*)::int n from cycles where env=$1 and status in ('pending','open','reducing')", [env]);
    if (live.n >= c.policy.maxPositions) { await decide(t, env, ev, symbol, "veto", "max_positions", scored); return null; }
    const R = await one<any>(t, "select coalesce(sum(amount),0) r from reservations where env=$1 and status='held'", [env]);
    const sz = sizeBuy({ equity: c.account.equity, cash: c.account.cash, reservations: R.r, feeCushion: FEE_CUSHION, policyMinCash: c.policy.minCashUsd, activeCapBps: c.policy.maxWeightBps, heldQty: 0, conservativeMark: 0, outstandingBuyValue: 0, buyLimit: limit });
    const decisionId = await decide(t, env, ev, symbol, sz.veto ? "veto" : "enter", sz.veto ?? "entered", { ...scored, operands: { ...scored.operands, ...sz.operands, evidence } });
    if (sz.veto || !decisionId) return null;
    const cy = await one<{ id: number }>(t, "insert into cycles(env, symbol, decision_id, source_id, status, corr) values ($1,$2,$3,$4,'pending',$5) returning id", [env, symbol, decisionId, ev.source_id, ev.corr]);
    const res = await one<{ id: number }>(t, "insert into reservations(env, decision_id, symbol, qty, limit_price, amount, status, operands, corr) values ($1,$2,$3,$4,$5,$6,'held',$7,$8) returning id", [env, decisionId, symbol, sz.qty, limit.toString(), limit.mul(sz.qty).toString(), JSON.stringify(sz.operands), ev.corr]);
    const o = await one<{ id: number }>(t, "insert into orders(env, client_order_id, cycle_id, reservation_id, symbol, side, type, qty, limit_price, status, reason, corr) values ($1,$2,$3,$4,$5,'buy','limit',$6,$7,'reserved','entry',$8) returning id",
      [env, `al-b-${env.slice(0, 1)}${decisionId}`, cy!.id, res!.id, symbol, sz.qty, limit.toString(), ev.corr]);
    await audit(t, env, "entries", "reserved", "decisions", decisionId, { symbol, qty: sz.qty, limit: limit.toString() });
    return o!.id;
  });
  if (!orderId) return false;
  await submit(db, env, c.broker, orderId);
  return true;
}

/** Revalidate queued/open buys against the current policy; cancel any that no longer pass (incl. a tightened cap). */
export async function revalidateOpenBuys(db: Db, env: string, broker: Alpaca, policy: PolicyParams, gate: string[], equity: string) {
  const buys = await db.query<any>("select * from orders where env=$1 and side='buy' and ours and status in ('accepted','partial') and broker_order_id is not null", [env]);
  const capValue = D(Math.min(1000, policy.maxWeightBps)).div(10000).mul(equity);
  let canceled = 0;
  for (const b of buys) {
    const why = gate.length ? `gate:${gate[0]}` : policy.entriesPaused ? "paused" : policy.excludedSymbols.includes(b.symbol) ? "excluded" : D(b.limit_price).mul(b.qty).gt(capValue) ? "over_new_cap" : null;
    if (!why) continue;
    await broker.cancelOrder(b.broker_order_id);
    await audit(db, env, "policy", "buy_canceled_revalidation", "orders", b.id, { why, policyCap: policy.maxWeightBps });
    canceled++;
  }
  return canceled;
}
