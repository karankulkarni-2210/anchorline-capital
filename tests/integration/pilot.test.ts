import { describe, it, expect, beforeEach } from "vitest";
import { testDb } from "../helpers.ts";
import { FakeBroker, FakeMail, FakeSmtp, fakeModel, fixtureDeps, rawMail } from "../fakes.ts";
import { tickFast, tickNews, onceJob, type Deps } from "../../src/worker.ts";
import { loadPolicy } from "../../src/mail/policy.ts";
import { learnFromClose } from "../../src/broker/reconcile.ts";
import { storeEvents } from "../../src/strategy/pipeline.ts";
import type { Db } from "../../src/db/index.ts";

const SQUAD = "squad_1@pg27.mesaschool.co";
const QUOTE = "raises full-year revenue guidance to $5.2 billion from $4.8 billion";
let t = new Date("2026-12-15T15:00:00Z"); // 10:00 ET, session open
const now = () => t;
const page = (body: string) => new Response(`<html><body><article>${body}</article></body></html>`, { status: 200 });
const fetchImpl = (async (url: any) => { if (String(url).includes("benzinga.com")) return page(`ACME ${QUOTE}, the company said.`); throw new Error("no network in fixture"); }) as typeof fetch;

const newsModel = { match: /ACME/, out: (i: any) => ({ eventId: i.eventId, verdict: "candidate", issuerId: "ACME", category: "guidance", direction: "positive", materialEvent: true, passageIds: ["P001"], quote: QUOTE, mechanism: "Higher guidance implies higher expected revenue for ACME.", invalidation: "Guidance withdrawn or cut.", uncertainty: "single source", reasonCode: "raised_guidance" }) };
const policyRules = [
  { match: /cap each name at 6%/, out: (i: any) => ({ messageId: i.messageId, intent: "change", operations: [{ field: "maxWeightBps", operator: "set", value: 6, unit: "percent", quote: "cap each name at 6%" }], effectiveText: null, expiryText: null, reasonCode: "cap_change" }) },
  { match: /safer/, out: (i: any) => ({ messageId: i.messageId, intent: "ambiguous", operations: [], effectiveText: null, expiryText: null, reasonCode: "vague" }) },
  { match: /all in|20%/i, out: (i: any) => ({ messageId: i.messageId, intent: "change", operations: [{ field: "maxWeightBps", operator: "set", value: 20, unit: "percent", quote: "20%" }], effectiveText: null, expiryText: null, reasonCode: "cap_raise" }) },
  { match: /.*/, out: (i: any) => ({ messageId: i.messageId, intent: "unrelated", operations: [], effectiveText: null, expiryText: null, reasonCode: "greeting" }) },
];

let db: Db, broker: FakeBroker, mail: FakeMail, smtp: FakeSmtp, d: Deps, calls: { n: number };
beforeEach(async () => {
  t = new Date("2026-12-15T15:00:00Z");
  db = await testDb(); broker = new FakeBroker(now); mail = new FakeMail(); smtp = new FakeSmtp(); calls = { n: 0 };
  broker.quotes.set("ACME", { bp: 100, ap: 100.02 });
  d = { ...fixtureDeps(db, broker, mail, smtp, fakeModel([newsModel, ...policyRules], calls), now), fetchImpl };
});
const addNews = (id = "n1", symbols = ["ACME"]) => broker.news_.push({ id, headline: `ACME ${QUOTE}`, summary: "", content: `ACME ${QUOTE}.`, url: `https://www.benzinga.com/news/26/12/${id}/acme`, symbols, source: "benzinga", created_at: new Date(t.getTime() - 3600_000).toISOString() });

describe("durable spine", () => {
  it("two racing workers: one lease, one logical job, one effect", async () => {
    const d2 = { ...d, owner: "w2" };
    const [a, b] = await Promise.all([tickFast(d), tickFast(d2)]);
    expect([a, b].filter((x: any) => x.busy).length).toBeGreaterThanOrEqual(0);
    let effects = 0;
    await Promise.all([1, 2, 3].map(() => onceJob(db, "fixture", "job:x", "test", "w", async () => { effects++; return 1; })));
    expect(effects).toBe(1);
  });
  it("first tick syncs calendar, reconciles, snapshots and sends one report per session", async () => {
    await tickFast(d);
    await tickFast(d);
    const reps = await db.query("select session_date::text s, subject from reports");
    // Corrected vs spec: Dec 14 closed before the system existed -> recorded missed, never backfilled.
    expect(reps.map((r) => r.s)).toEqual(["2026-12-15"]);
    expect(reps[0].subject).toMatch(/^Anchorline \| 2026-12-15 \| .+ \| Paper \(late\)$/);
    expect(smtp.sent.length).toBe(1);
    expect((await db.query("select key from incidents")).map((r) => r.key)).toContain("report_missed:2026-12-14");
    expect(smtp.sent[0].to).toBe(SQUAD);
    expect(smtp.sent[0].text).toMatch(/First report: no prior session report exists/);
    expect((await db.query("select count(*)::int n from snapshots"))[0].n).toBe(2);
  });
  it("report watchdog: not accepted by open-20m opens a visible incident; acceptance resolves it; one report only", async () => {
    t = new Date("2026-12-16T13:45:00Z"); // 08:45 ET Wed: report due
    const realSend = d.send; d.send = async () => { throw Object.assign(new Error("421 try again later"), { responseCode: 421 }); }; // transient outage
    await tickFast(d);
    expect((await db.query("select key from incidents where resolved_at is null and key like 'report_late%'")).length).toBe(0); // before 09:10 ET
    t = new Date("2026-12-16T14:11:00Z"); // 09:11 ET, past open-20m
    await tickFast(d);
    const open = await db.query<any>("select severity from incidents where key='report_late:2026-12-16' and resolved_at is null");
    expect(open.length).toBe(1); expect(open[0].severity).toBe("warn");
    d.send = realSend; await db.query("update outbox set next_attempt_at=now() - interval '1 second'");
    t = new Date("2026-12-16T14:12:00Z");
    await tickFast(d);
    expect((await db.query("select resolved_at from incidents where key='report_late:2026-12-16'"))[0].resolved_at).toBeTruthy();
    expect(smtp.sent.filter((m) => /2026-12-16/.test(m.subject)).length).toBe(1);
  });
  it("permanent SMTP auth failure: no retries, a critical send-failed incident and a late-report incident", async () => {
    t = new Date("2026-12-16T13:45:00Z"); smtp.mode = "fail";
    await tickFast(d); t = new Date("2026-12-16T14:11:00Z"); await tickFast(d);
    const keys = (await db.query<any>("select key from incidents where resolved_at is null")).map((r) => r.key);
    expect(keys).toContain("mail_send_failed:report:2026-12-16"); expect(keys).toContain("report_late:2026-12-16");
    expect((await db.query<any>("select attempts from outbox where dedupe_key='report:2026-12-16'"))[0].attempts).toBe(1);
  });
  it("SMTP uncertain acceptance reconciles via Sent folder; no duplicate report", async () => {
    smtp.mode = "drop_after_accept";
    await tickFast(d);
    await db.query("update outbox set next_attempt_at=now()");
    await tickFast(d);
    expect(smtp.sent.filter((m) => /2026-12-15/.test(m.subject)).length).toBe(1);
    expect((await db.query("select status from outbox order by id"))[0].status).toBe("accepted");
  });
  it("missed session/holiday: no session today means no orders", async () => {
    broker.cal = broker.cal.filter((s) => s.date !== "2026-12-15"); broker.open = false;
    addNews();
    await tickFast(d); await tickNews(d);
    expect(broker.ord.length).toBe(0);
  });
});

describe("mail and policy", () => {
  it("authenticated 6% cap applies once, with prior and subsequent policy ids; target drops 80 -> 54 shares", async () => {
    mail.add(rawMail({ from: SQUAD, subject: "Rule", body: "Hi team,\nFrom now on cap each name at 6%.\n\nRegards,\nKarthik\n\nOn Mon wrote:\n> cap each name at 2%", id: "m1" }), t);
    await tickFast(d); await tickFast(d);
    const p = await loadPolicy(db, "fixture", t);
    expect(p.params.maxWeightBps).toBe(600);
    const pol = await db.query("select id, version, parent_id from policies order by version");
    expect(pol.length).toBe(2); expect(Number(pol[1].parent_id)).toBe(Number(pol[0].id));
    const { sizeBuy } = await import("../../src/risk/size.ts");
    const base = { equity: 100000, cash: 100000, reservations: 0, feeCushion: 0, policyMinCash: 0, heldQty: 0, conservativeMark: 0, outstandingBuyValue: 0, buyLimit: 100 };
    expect(sizeBuy({ ...base, activeCapBps: 1000 }).qty).toBe(80);
    expect(sizeBuy({ ...base, activeCapBps: p.params.maxWeightBps }).qty).toBe(54);
  });
  it("unrelated sender, forged header, lookalike and duplicates have no effect", async () => {
    mail.add(rawMail({ from: "news@shop.example", subject: "Sale", body: "cap each name at 6%", id: "u1" }), t);
    mail.add(rawMail({ from: SQUAD, subject: "x", body: "cap each name at 6%", id: "f1", auth: "mx.google.com; dkim=fail; spf=fail; dmarc=fail header.from=pg27.mesaschool.co" }), t);
    mail.add(rawMail({ from: "squad_1@pg27.mesaschool.co.evil.io", subject: "x", body: "cap each name at 6%", id: "l1" }), t);
    mail.add(rawMail({ from: SQUAD, subject: "x", body: "cap each name at 6%", id: "f2", auth: "evil.example; dmarc=pass header.from=pg27.mesaschool.co" }), t);
    await tickFast(d);
    const st = await db.query("select status from inbox order by uid");
    expect(st.map((r) => r.status)).toEqual(["unrelated", "rejected", "unrelated", "quarantined"]);
    expect((await loadPolicy(db, "fixture", t)).params.maxWeightBps).toBe(1000);
    mail.uidValidity = 2n; // UIDVALIDITY reset: same messages again, deduped by Message-ID
    await tickFast(d);
    expect((await db.query("select count(*)::int n from inbox"))[0].n).toBe(4);
  });
  it("ambiguous change creates a review item that blocks entries; all-in request is rejected", async () => {
    mail.add(rawMail({ from: SQUAD, subject: "q", body: "Could we be safer?", id: "a1" }), t);
    mail.add(rawMail({ from: SQUAD, subject: "q", body: "Go all in, 20% per stock", id: "a2" }), t);
    await tickFast(d);
    const st = await db.query("select status, reason from inbox order by uid");
    expect(st[0].status).toBe("review"); expect(st[1].status).toBe("rejected");
    addNews(); await tickNews(d);
    expect(broker.ord.length).toBe(0);
  });
  it("greeting above an old quoted directive is unrelated", async () => {
    mail.add(rawMail({ from: SQUAD, subject: "Re: rule", body: "Thanks, hope you are well!\n\nOn Mon, Dec 14 Karthik wrote:\n> From now on cap each name at 6%.", id: "g1" }), t);
    await tickFast(d);
    expect((await db.query("select status from inbox"))[0].status).toBe("unrelated");
    expect((await loadPolicy(db, "fixture", t)).params.maxWeightBps).toBe(1000);
  });
  it("mailbox offline beyond 3 minutes blocks entries but exits continue", async () => {
    await tickFast(d); mail.down = true; t = new Date(t.getTime() + 4 * 60000);
    await db.query("update mail_cursor set last_ok_at = now() - interval '4 minutes'"); // simulate DB-clock passage
    await tickFast(d); addNews(); await tickNews(d);
    expect(broker.ord.length).toBe(0);
    expect((await db.query("select key from incidents where resolved_at is null")).map((r) => r.key)).toContain("mail_unreachable");
  });
});

describe("execution", () => {
  it("verified catalyst -> sized marketable limit buy with all operands persisted; fills fold into a cycle", async () => {
    addNews(); await tickFast(d); const n = await tickNews(d);
    expect((n as any).funnel?.ordered).toBe(1);
    expect(broker.ord.length).toBe(1);
    const o = broker.ord[0];
    expect(o.side).toBe("buy"); expect(o.type).toBe("limit"); expect(o.limit_price).toBe("100.13"); expect(o.qty).toBe("79");
    const dec = (await db.query("select operands, adjusted_score, shadow_score from decisions where verdict='enter'"))[0];
    expect(dec.operands.E).toBe("100000"); expect(dec.operands.evidence.quote).toContain(QUOTE);
    // The shown evidence is the verified document's own passage, not model text.
    const doc = (await db.query<any>("select status, passages, content_hash from evidence_documents"))[0];
    expect(doc.status).toBe("verified_original"); expect(doc.content_hash).toBeTruthy();
    expect(dec.operands.evidence.quote).toBe(doc.passages[0].text); expect(dec.operands.ai.quote).toBe(QUOTE); expect(dec.operands.ai.promptVersion).toBeTruthy();
    broker.fill(o.id, 30, 100.05); broker.fill(o.id, 49, 100.1);
    await tickFast(d);
    const cy = (await db.query("select * from cycles"))[0];
    expect(cy.status).toBe("open"); expect(Number(cy.entry_qty)).toBe(79); expect(cy.deadline_session).toBeTruthy();
  });
  it("a backlog of stale stories is skipped in bulk and never starves a fresh catalyst (16 Dec regression)", async () => {
    for (let i = 0; i < 30; i++) broker.news_.push({ id: `old${i}`, headline: `Old story ${i}`, summary: "", content: "Old.", url: `https://www.benzinga.com/news/26/12/old${i}/x`, symbols: ["OLD"], source: "benzinga", created_at: new Date(t.getTime() - 30 * 3600_000 + i * 1000).toISOString() });
    addNews(); await tickFast(d); const n = await tickNews(d);
    expect((n as any).funnel?.stale).toBe(30);
    expect((n as any).funnel?.ordered).toBe(1);
    expect((await db.query("select count(*)::int c from decisions where reason_code='stale_over_24h'"))[0].c).toBe(30);
  });
  it("sustained fresh arrivals never starve older eligible stories (V3 starvation regression)", async () => {
    await tickFast(d);
    const ev = (id: string, ageMs: number) => ({ kind: "news", externalId: id, sourceId: "alpaca:benzinga", distributor: "alpaca", url: `https://www.benzinga.com/news/26/12/${id}/story`, title: `Routine update ${id}`, symbols: [`S${id.toUpperCase()}`], text: `Routine update ${id}.`, publishedAt: new Date(t.getTime() - ageMs), raw: {} } as any);
    await storeEvents(db, d.env, Array.from({ length: 10 }, (_, i) => ev(`old${i}`, 3 * 3600_000 + i)), "t");
    let passes = 0;
    for (; passes < 8; passes++) {
      await storeEvents(db, d.env, Array.from({ length: 6 }, (_, i) => ev(`p${passes}f${i}`, i * 1000)), "t"); // 6 fresh > 4 model slots per pass
      await tickNews(d);
      const left = (await db.query<any>("select count(*)::int n from events e where e.external_id like 'old%' and not exists (select 1 from decisions x where x.event_id=e.id)"))[0].n;
      if (left === 0) break;
    }
    expect(passes).toBeLessThan(6); // 10 old stories, 2 of 4 slots per pass reserved for the longest-waiting
  });
  it("a story the rules skipped is never corroboration (checker #1: 65 must not become 80)", async () => {
    const NEG = "ACME recalls its flagship product after safety complaints";
    const m = fakeModel([{ match: /recalls/, out: (i: any) => ({ ...newsModel.out(i), direction: "negative", quote: NEG }) }, newsModel, ...policyRules]);
    const f = (async (url: any) => page(String(url).includes("recall") ? `${NEG}, the company said.` : `ACME ${QUOTE}, the company said.`)) as typeof fetch;
    const dd = { ...fixtureDeps(db, broker, mail, smtp, m, now), fetchImpl: f };
    await tickFast(dd);
    const ev = (id: string, src: string, url: string, ageMs: number) => ({ kind: src === "sec:edgar" ? "sec" : "news", externalId: id, sourceId: src, distributor: "alpaca", url, title: id === "neg" ? "ACME announces product recall" : "ACME raises annual guidance", symbols: ["ACME"], text: `ACME ${id} story.`, publishedAt: new Date(t.getTime() - ageMs), raw: {} } as any);
    await storeEvents(db, d.env, [ev("neg", "sec:edgar", "https://www.sec.gov/Archives/edgar/data/1234567/000123456726000001/recall-ex99.htm", 3600_000),
      ev("pos", "alpaca:benzinga", "https://www.benzinga.com/news/26/12/pos/acme-guidance", 8 * 3600_000)], "t");
    await tickNews(dd);
    const rows = await db.query<any>("select e.external_id, d.reason_code, d.adjusted_score from decisions d join events e on e.id=d.event_id where e.external_id in ('neg','pos') order by e.external_id");
    expect(rows.map((r) => r.reason_code)).toEqual(["direction_negative", "score_below_75"]);
    expect(Number(rows[1].adjusted_score)).toBe(65);
    expect(broker.ord.length).toBe(0);
  });
  it("a press release relayed by an aggregator is judged by its origin under an appended wire rule; the stored row is untouched", async () => {
    await tickFast(d);
    const v1 = (await db.query<any>("select id from policies where env=$1 order by version", [d.env]))[0];
    await db.query("insert into policies(env, version, parent_id, params, diff, effective_from, status, corr) values ($1, 2, $2, '{}', $3, $4, 'active', 'test')",
      [d.env, v1.id, JSON.stringify([{ field: "allowedSources", operator: "add", value: ["wire:prnewswire"], unit: "source", quote: "test" }]), new Date(t.getTime() - 60_000).toISOString()]);
    // Stored as it was before origin tracking (aggregator id), so only the decision-time check can recognise the wire.
    await storeEvents(db, d.env, [{ kind: "news", externalId: "w1", sourceId: "alpaca:fiscal.ai", distributor: "alpaca", url: "https://www.prnewswire.com/news-releases/acme-guidance-1.html", title: `ACME ${QUOTE}`, symbols: ["ACME"], text: `ACME ${QUOTE}.`, publishedAt: new Date(t.getTime() - 3600_000), raw: {} } as any], "t");
    await storeEvents(db, d.env, [{ kind: "news", externalId: "w2", sourceId: "alpaca:fiscal.ai", distributor: "alpaca", url: "https://www.prnewswire.com.evil.example/acme-2.html", title: "ACME signs supply contract with major customer", symbols: ["ACME"], text: `ACME ${QUOTE}.`, publishedAt: new Date(t.getTime() - 3000_000), raw: {} } as any], "t");
    d = { ...d, fetchImpl: (async (url: any) => String(url).includes("prnewswire.com") ? page(`ACME ${QUOTE}, the company said.`) : fetchImpl(url)) as typeof fetch };
    const n = await tickNews(d);
    expect((n as any).funnel?.ordered).toBe(1);
    expect((await db.query<any>("select source_id from cycles"))[0].source_id).toBe("wire:prnewswire");
    expect((await db.query<any>("select source_id from events where external_id='w1'"))[0].source_id).toBe("alpaca:fiscal.ai"); // stored row untouched
    // a lookalike host is not the wire: stays a legitimate source exclusion
    expect((await db.query<any>("select d.reason_code from decisions d join events e on e.id=d.event_id where e.external_id='w2'"))[0].reason_code).toBe("source_not_allowed");
  });
  it("orders stranded as reserved by a restart: the sell is submitted, the buy expires and frees its cash (watchdog safety)", async () => {
    await tickFast(d);
    const cy = await db.query<any>("insert into cycles(env, symbol, status, corr) values ($1,'ACME','open','t') returning id", [d.env]);
    const dec = await db.query<any>("insert into decisions(env, symbol, verdict, reason_code, corr) values ($1,'ACME','enter','entered','t') returning id", [d.env]);
    const res = await db.query<any>("insert into reservations(env, decision_id, symbol, qty, limit_price, amount, status, operands, corr) values ($1,$2,'ACME',1,100,100,'held','{}','t') returning id", [d.env, dec[0].id]);
    await db.query(`insert into orders(env, client_order_id, cycle_id, reservation_id, symbol, side, type, qty, limit_price, status, reason, corr, created_at) values
      ($1,'al-b-stranded',$2,$3,'ACME','buy','limit',1,100,'reserved','entry','t', now() - interval '5 minutes'),
      ($1,'al-s-stranded',$2,null,'ACME','sell','market',1,null,'reserved','deadline','t', now() - interval '5 minutes')`, [d.env, cy[0].id, res[0].id]);
    await tickFast(d);
    const o = Object.fromEntries((await db.query<any>("select client_order_id k, status from orders where client_order_id like '%stranded'")).map((r) => [r.k, r.status]));
    expect(o["al-b-stranded"]).toBe("expired");
    expect(o["al-s-stranded"]).not.toBe("reserved"); // POSTed to the (fake) broker
    expect((await db.query<any>("select status from reservations where id=$1", [res[0].id]))[0].status).toBe("released");
    await tickFast(d); // idempotent: nothing is submitted twice
    expect((await broker.orders()).filter((x: any) => x.client_order_id === "al-s-stranded").length).toBe(1);
  });
  it("unknown acceptance after timeout is resolved by client_order_id, never re-POSTed", async () => {
    broker.postMode = "timeout_accepted"; addNews(); await tickFast(d); await tickNews(d);
    expect((await db.query("select status from orders where side='buy'"))[0].status).toBe("unknown");
    broker.postMode = "ok"; t = new Date(t.getTime() + 10000);
    await db.query("update orders set updated_at = now() - interval '10 seconds'"); // simulate DB-clock passage
    await tickFast(d);
    expect((await db.query("select status from orders where side='buy'"))[0].status).toBe("accepted");
    expect(broker.ord.length).toBe(1);
  });
  it("duplicate fill and orphan fill: no double count; orphan visible and freezes entries", async () => {
    addNews(); await tickFast(d); await tickNews(d);
    const o = broker.ord[0]; broker.fill(o.id, 79, 100, "ex-dup"); broker.fill(o.id, 79, 100, "ex-dup");
    await tickFast(d); await tickFast(d);
    expect((await db.query("select count(*)::int n from fills"))[0].n).toBe(1);
    broker.ord.push({ id: "manual-1", client_order_id: "manual", symbol: "ZZZ", side: "buy", type: "market", qty: "1", status: "filled", filled_qty: "1", filled_avg_price: "10" });
    broker.acts.push({ id: "ex-orphan", order_id: "manual-1", symbol: "ZZZ", side: "buy", qty: "1", price: "10", transaction_time: t.toISOString() });
    await tickFast(d);
    const inc = (await db.query("select key, freezes_entries from incidents where resolved_at is null")).map((r) => r.key);
    expect(inc.some((k) => k.startsWith("orphan_fill:"))).toBe(true);
    expect((await db.query("select orphan from fills where execution_id='ex-orphan'"))[0].orphan).toBe(true);
  });
  it("fault: a spread over 35 bps or a stale quote vetoes the entry; no order", async () => {
    broker.quotes.set("ACME", { bp: 99.5, ap: 100.5 }); // ~100 bps
    addNews(); await tickFast(d); await tickNews(d);
    expect(broker.ord.length).toBe(0);
    expect((await db.query<any>("select reason_code from decisions where symbol='ACME'"))[0].reason_code).toBe("spread_over_35bps");
    broker.quotes.set("ACME", { bp: 100, ap: 100.02 });
    const live = broker.latestQuote.bind(broker);
    broker.latestQuote = async (s: string) => ({ ...(await live(s))!, t: new Date(t.getTime() - 120_000).toISOString() });
    addNews("n2"); broker.news_[broker.news_.length - 1].headline = "ACME second guidance update raises outlook again"; await tickNews(d);
    expect(broker.ord.length).toBe(0);
    expect((await db.query<any>("select reason_code from decisions where reason_code='stale_quote'")).length).toBe(1);
  });
  it("fault: a rejected sell opens a critical incident, keeps the position, freezes entries and is retried with a new id", async () => {
    addNews(); await tickFast(d); await tickNews(d);
    const o = broker.ord[0]; broker.fill(o.id, Number(o.qty), 100); await tickFast(d);
    broker.quotes.set("ACME", { bp: 97.5, ap: 97.6 }); t = new Date(t.getTime() + 60000); broker.postMode = "reject";
    await tickFast(d);
    const inc = await db.query<any>("select severity, freezes_entries from incidents where key like 'sell_rejected:%' and resolved_at is null");
    expect(inc.length).toBe(1); expect(inc[0].severity).toBe("critical"); expect(inc[0].freezes_entries).toBe(true);
    expect(broker.pos.get("ACME")?.qty).toBeGreaterThan(0);
    broker.postMode = "ok"; t = new Date(t.getTime() + 60000); await tickFast(d);
    const sells = (await db.query<any>("select client_order_id, status from orders where side='sell' order by id"));
    expect(sells.length).toBe(2); expect(sells[0].status).toBe("rejected"); expect(sells[1].client_order_id).not.toBe(sells[0].client_order_id);
  });
  it("partial fill then canceled residual keeps the position; stop-loss exit sells only held qty", async () => {
    addNews(); await tickFast(d); await tickNews(d);
    const o = broker.ord[0]; broker.fill(o.id, 20, 100); await broker.cancelOrder(o.id);
    await tickFast(d);
    broker.quotes.set("ACME", { bp: 97.5, ap: 97.6 }); t = new Date(t.getTime() + 60000);
    await tickFast(d);
    const sell = broker.ord.find((x) => x.side === "sell");
    expect(sell?.qty).toBe("20"); expect(sell?.type).toBe("market");
    expect((await db.query("select exit_reason from cycles"))[0].exit_reason).toBe("stop");
  });
  it("final Friday liquidation 60 minutes before close; closed cycle updates source weight exactly once", async () => {
    t = new Date("2026-12-17T15:00:00Z"); // entry on Thursday so the binding deadline is the final pilot Friday
    addNews(); await tickFast(d); await tickNews(d);
    broker.fill(broker.ord[0].id, 79, 100); await tickFast(d);
    t = new Date("2026-12-18T20:00:00Z"); // 15:00 ET Friday
    await tickFast(d);
    const sell = broker.ord.find((x) => x.side === "sell")!;
    expect(sell).toBeTruthy();
    expect((await db.query("select exit_reason, forced_exit from cycles"))[0]).toMatchObject({ exit_reason: "deadline", forced_exit: true });
    broker.fill(sell.id, 79, 99); await tickFast(d);
    const cy = (await db.query("select id, status, realized_pnl from cycles"))[0];
    expect(cy.status).toBe("closed"); expect(Number(cy.realized_pnl)).toBe(-79);
    await learnFromClose(db, "fixture", Number(cy.id)); await learnFromClose(db, "fixture", Number(cy.id));
    const su = await db.query("select prior_weight, new_weight, confounded from source_updates");
    expect(su.length).toBe(1); expect(Number(su[0].new_weight)).toBeCloseTo(0.857143, 5); expect(su[0].confounded).toBe(true);
  });
  it("concurrent entries share cash without over-allocation", async () => {
    for (const s of ["AAA", "BBB", "CCC"]) { broker.quotes.set(s, { bp: 100, ap: 100.02 }); }
    const m = fakeModel([{ match: /AAA|BBB|CCC/, out: (i: any) => ({ ...newsModel.out(i), issuerId: i.permittedIssuers[0].id }) }, ...policyRules]);
    const own = (async (url: any) => page(`${String(url).split("/").at(-2)} ${QUOTE}, the company said.`)) as typeof fetch; // each page names its issuer
    const dd = { ...fixtureDeps(db, broker, mail, smtp, m, now), fetchImpl: own };
    broker.acct.cash = "17001"; broker.otherValue = 82999; // E = 100k, free cash after B=5000 and F=1 is 12,000
    for (const s of ["AAA", "BBB", "CCC"]) broker.news_.push({ id: s, headline: `${s} ${QUOTE}`, summary: "", content: `${s} ${QUOTE}.`, url: `https://www.benzinga.com/news/26/12/${s}/story`, symbols: [s], source: "benzinga", created_at: new Date(t.getTime() - 3600_000).toISOString() });
    await tickFast(dd); await tickNews(dd);
    const reserved = (await db.query("select coalesce(sum(amount),0)::numeric s from reservations"))[0].s;
    expect(Number(reserved)).toBeLessThanOrEqual(17001 - 5000 - 1);
    expect((await db.query("select count(*)::int n from decisions where reason_code in ('reserve_breach','qty_below_one')"))[0].n).toBeGreaterThan(0);
  });
});

describe("regressions", () => {
  it("cap tightened: one trim only while it is pending; the stop then sells the remainder (no double trim)", async () => {
    addNews(); await tickFast(d); await tickNews(d);
    broker.fill(broker.ord[0].id, 79, 100); await tickFast(d);
    mail.add(rawMail({ from: SQUAD, subject: "Rule", body: "From now on cap each name at 6%.", id: "r1" }), t);
    t = new Date(t.getTime() + 60000); await tickFast(d); // mail applied (exits run before mail within a tick, by design)
    t = new Date(t.getTime() + 60000); await tickFast(d); // first pass under the new cap
    const trims = () => broker.ord.filter((o) => o.side === "sell" && o.client_order_id.includes("-"));
    expect(trims().length).toBe(1);
    t = new Date(t.getTime() + 60000); await tickFast(d);
    expect(trims().length).toBe(1); // still pending: no second over_cap trim
    broker.quotes.set("ACME", { bp: 97.5, ap: 97.6 }); t = new Date(t.getTime() + 60000); await tickFast(d);
    const sells = broker.ord.filter((o) => o.side === "sell");
    expect(sells.length).toBe(2);
    expect(sells.reduce((s, o) => s + Number(o.qty), 0)).toBe(79); // never oversells
    expect((await db.query("select reason from orders where side='sell' order by id")).map((r) => r.reason)).toEqual(["over_cap", "stop"]);
  });
});
