// Isolated end-to-end proof: one catalyst from authenticated rule mail to learning, stage by stage, with evidence rows.
// Broker, mailbox, SMTP and web pages are fakes; the database is an in-memory PGlite. Nothing here reaches Alpaca,
// Gmail or the pilot database. The model is either scripted (CI) or real Gemini (scripts/e2e-stages.ts).
import { testDb } from "../helpers.ts";
import { FakeBroker, FakeMail, FakeSmtp, fakeModel, fixtureDeps, rawMail } from "../fakes.ts";
import { tickFast, tickNews } from "../../src/worker.ts";
import { loadPolicy } from "../../src/mail/policy.ts";
import type { ModelCtx } from "../../src/ai/gemini.ts";

export const SQUAD = "squad_1@pg27.mesaschool.co";
const FACT = "raises full-year revenue guidance to $5.2 billion from $4.8 billion";
const DOC = `ACME Inc. (NASDAQ: ACME) today ${FACT}, citing stronger orders. Chief executive officer said demand is broad-based. The company will discuss results on a call.`;
export interface Stage { n: number; name: string; pass: boolean; evidence: string }

export async function runStages(model: "scripted" | Pick<ModelCtx, "apiKey" | "model">): Promise<{ stages: Stage[]; passed: number; total: number }> {
  let t = new Date("2026-12-16T15:00:00Z"); // Wed 10:00 ET
  const now = () => t;
  const db = await testDb(), broker = new FakeBroker(now), mail = new FakeMail(), smtp = new FakeSmtp();
  broker.quotes.set("ACME", { bp: 100, ap: 100.02 });
  const gen = fakeModel([
    { match: /cap each name at 6%/, out: (i: any) => ({ messageId: i.messageId, intent: "change", operations: [{ field: "maxWeightBps", operator: "set", value: 6, unit: "percent", quote: "cap each name at 6%" }], effectiveText: null, expiryText: null, reasonCode: "cap_change" }) },
    { match: /ACME/, out: (i: any) => ({ eventId: i.eventId, verdict: "candidate", issuerId: "ACME", category: "guidance", direction: "positive", materialEvent: true, passageIds: ["P001"], quote: FACT, mechanism: "Higher guidance implies higher expected revenue.", invalidation: "Guidance withdrawn.", uncertainty: "single source", reasonCode: "raised_guidance" }) },
  ]);
  const base = fixtureDeps(db, broker, mail, smtp, gen, now);
  const d = { ...base, fetchImpl: (async (url: any) => String(url).includes("benzinga.com") ? new Response(`<html><body><nav>Menu</nav><article>${DOC}</article></body></html>`) : Promise.reject(new Error("no network"))) as typeof fetch,
    model: model === "scripted" ? base.model : { ...base.model, generate: undefined, apiKey: model.apiKey, model: model.model } };
  const stages: Stage[] = [];
  const q = async (sql: string, p: any[] = []) => db.query<any>(sql, p);
  const stage = (name: string, pass: boolean, evidence: unknown) => stages.push({ n: stages.length + 1, name, pass: !!pass, evidence: typeof evidence === "string" ? evidence : JSON.stringify(evidence) });
  const safe = async (name: string, f: () => Promise<[boolean, unknown]>) => { try { const [p, e] = await f(); stage(name, p, e); } catch (e: any) { stage(name, false, `threw: ${e?.message}`); } };

  // Rule mail and the first tick.
  mail.add(rawMail({ from: SQUAD, subject: "Rule", body: "Hi team,\nFrom now on cap each name at 6%.\n\nRegards", id: "e2e-m1" }), t);
  await tickFast(d); await tickFast(d);
  await safe("isolated database migrated", async () => { const r = await q("select count(*)::int n from schema_migrations"); return [r[0].n >= 5, `${r[0].n} migrations`]; });
  await safe("exchange calendar synced", async () => { const r = await q("select count(*)::int n from sessions where session_date between '2026-12-14' and '2026-12-18'"); return [r[0].n === 5, `${r[0].n} sessions 14–18 Dec`]; });
  await safe("broker reconciled to a snapshot", async () => { const r = await q("select count(*)::int n, max(equity) e from snapshots"); return [r[0].n >= 1, r[0]]; });
  await safe("base policy v1 recorded", async () => { const r = await q("select version from policies order by version limit 1"); return [r[0]?.version === 1, r[0]]; });
  await safe("authenticated rule mail stored", async () => { const r = await q("select status from inbox"); return [r.length === 1, r]; });
  await safe("6% cap applied with parent policy id", async () => { const r = await q("select version, parent_id from policies order by version"); const p = await loadPolicy(db, d.env, t); return [r.length === 2 && !!r[1].parent_id && p.params.maxWeightBps === 600, { versions: r.length, maxWeightBps: p.params.maxWeightBps }]; });
  await safe("pre-open report sent to the squad address (fake SMTP)", async () => [smtp.sent.length >= 1 && smtp.sent.every((m: any) => m.to === SQUAD), smtp.sent.map((m: any) => m.subject)]);
  await safe("outbox records report accepted", async () => { const r = await q("select status from outbox where kind='report'"); return [r.some((x) => x.status === "accepted"), r]; });

  // Catalyst.
  broker.news_.push({ id: "e2e-n1", headline: `ACME ${FACT}`, summary: "", content: `ACME ${FACT}.`, url: "https://www.benzinga.com/news/26/12/e2e/acme-raises-guidance", symbols: ["ACME"], source: "benzinga", created_at: new Date(t.getTime() - 3600_000).toISOString() });
  const news: any = await tickNews(d);
  const dec = (await q("select * from decisions where symbol='ACME' order by id desc limit 1"))[0];
  await safe("news ingested and stored once", async () => { const r = await q("select count(*)::int n, min(source_id) s from events where external_id='e2e-n1'"); return [r[0].n === 1, r[0]]; });
  await safe("original document retrieved before the model", async () => { const r = await q("select status, publisher, content_hash from evidence_documents"); return [r[0]?.status === "verified_original", r[0]]; });
  await safe("document split into hashed passages; navigation removed", async () => { const r = await q("select passages from evidence_documents"); const p = r[0]?.passages ?? []; return [p.length >= 1 && !JSON.stringify(p).includes("Menu"), `${p.length} passages`]; });
  await safe("model called once with a valid structured answer", async () => { const r = await q("select count(*)::int n, bool_and(valid) v, min(prompt_version) pv from model_calls where purpose='news'"); return [r[0].n === 1 && r[0].v, r[0]]; });
  await safe("model cited passage IDs that exist", async () => [Array.isArray(dec?.operands?.evidence?.passageIds) && dec.operands.evidence.passageIds.length > 0 && dec.operands.evidence.passages.length === dec.operands.evidence.passageIds.length, dec?.operands?.evidence?.passageIds]);
  await safe("shown evidence is the document's own text containing the fact", async () => [String(dec?.operands?.evidence?.quote ?? "").includes(FACT) && DOC.includes(String(dec?.operands?.evidence?.passages?.[0]?.text ?? "x")), dec?.operands?.evidence?.quote]);
  await safe("liquidity check passed with operands", async () => [Number(dec?.operands?.evidence?.medianDv) > 0, { medianDv: dec?.operands?.evidence?.medianDv }]);
  await safe("quote fresh and spread within 35 bps", async () => [Number(dec?.operands?.spreadBps ?? dec?.operands?.evidence?.spreadBps) <= 35, dec?.operands?.spreadBps ?? dec?.operands?.evidence?.spreadBps]);
  await safe("score at or above 75 recorded with shadow", async () => [Number(dec?.adjusted_score) >= 75 && dec?.shadow_score !== null, { adjusted: dec?.adjusted_score, shadow: dec?.shadow_score }]);
  await safe("sized under the authenticated 6% cap", async () => { const qty = Number(dec?.operands?.qty), cost = Number(dec?.operands?.cost); return [dec?.verdict === "enter" && cost <= 6000 && qty >= 1, { qty, cost, k: dec?.operands?.k }]; });
  await safe("cash reserved before dispatch", async () => { const r = await q("select amount, status from reservations"); return [r.length === 1, r[0]]; });
  await safe("one paper limit order with a client order id", async () => [broker.ord.length === 1 && broker.ord[0].type === "limit" && !!broker.ord[0].client_order_id, broker.ord.map((o) => ({ side: o.side, qty: o.qty, limit: o.limit_price }))]);
  await safe("funnel reported the order", async () => [news?.funnel?.ordered === 1, news?.funnel]);

  // Fill, hold, exit, learn.
  const buy = broker.ord[0]; if (buy) broker.fill(buy.id, Number(buy.qty), 100.02);
  t = new Date(t.getTime() + 60_000); await tickFast(d);
  await safe("buy fill ingested once", async () => { const r = await q("select count(*)::int n, sum(qty) q from fills where side='buy'"); return [r[0].n === 1, r[0]]; });
  await safe("cycle opened with a 3-session deadline", async () => { const r = await q("select status, deadline_session::text dl from cycles"); return [r[0]?.status === "open" && r[0]?.dl === "2026-12-18", r[0]]; });
  await safe("exposure within the active cap after fill", async () => { const r = await q("select equity from snapshots order by id desc limit 1"); return [Number(buy?.qty) * 100.02 <= 0.06 * Number(r[0].equity), { value: Number(buy?.qty) * 100.02, equity: r[0].equity }]; });
  broker.quotes.set("ACME", { bp: 104.5, ap: 104.52 }); t = new Date(t.getTime() + 60_000); await tickFast(d);
  const sell = broker.ord.find((o) => o.side === "sell");
  await safe("exit rule fired (take-profit) and a sell was submitted", async () => { const r = await q("select exit_reason from cycles"); return [!!sell && r[0]?.exit_reason === "take_profit", { reason: r[0]?.exit_reason, qty: sell?.qty }]; });
  if (sell) broker.fill(sell.id, Number(sell.qty), 104.5);
  t = new Date(t.getTime() + 60_000); await tickFast(d); await tickFast(d);
  await safe("cycle closed flat with realized P&L", async () => { const r = await q("select status, realized_pnl from cycles"); return [r[0]?.status === "closed" && Number(r[0]?.realized_pnl) > 0, r[0]]; });
  await safe("source weight updated exactly once from the close", async () => { const r = await q("select prior_weight, new_weight from source_updates"); return [r.length === 1 && Number(r[0].new_weight) > Number(r[0].prior_weight), r]; });
  await safe("every step audited with a correlation id", async () => { const r = await q("select count(*)::int n, count(distinct corr)::int c from audit"); return [r[0].n > 5, r[0]]; });
  await safe("no unresolved critical incident at the end", async () => { const r = await q("select key from incidents where resolved_at is null and severity='critical'"); return [r.length === 0, r]; });
  await safe("isolation: no row written under the pilot env", async () => { const r = await q("select (select count(*) from decisions where env='pilot') + (select count(*) from orders where env='pilot') + (select count(*) from events where env='pilot') + (select count(*) from outbox where env='pilot') n"); return [Number(r[0].n) === 0, `${r[0].n} pilot rows`]; });
  return { stages, passed: stages.filter((s) => s.pass).length, total: stages.length };
}
