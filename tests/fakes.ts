import { BrokerError, type Alpaca } from "../src/broker/paper.ts";
import type { MailSource, FetchedMail } from "../src/mail/imap.ts";
import type { Sender } from "../src/mail/smtp.ts";
import type { Generate } from "../src/ai/gemini.ts";
import type { Deps } from "../src/worker.ts";
import type { Db } from "../src/db/index.ts";
import { loadConfig } from "../src/config.ts";

/** Deterministic in-memory paper broker. Fixture only; never mixed with pilot data. */
export class FakeBroker implements Alpaca {
  acct = { id: "acct-fixture", account_number: "PA0000FIX1", equity: "100000", cash: "100000", last_equity: "100000", status: "ACTIVE", trading_blocked: false, account_blocked: false };
  pos = new Map<string, { qty: number; avg: number; price: number }>();
  ord: any[] = []; acts: any[] = []; open: boolean | undefined = undefined; seq = 0; otherValue = 0; // otherValue: equity held outside tracked symbols (fixture only)
  quotes = new Map<string, { bp: number; ap: number }>();
  news_: any[] = [];
  postMode: "ok" | "timeout_accepted" | "timeout_lost" | "reject" = "ok";
  cal = [
    { date: "2026-12-14", open: "09:30", close: "16:00" }, { date: "2026-12-15", open: "09:30", close: "16:00" },
    { date: "2026-12-16", open: "09:30", close: "16:00" }, { date: "2026-12-17", open: "09:30", close: "16:00" },
    { date: "2026-12-18", open: "09:30", close: "16:00" }, { date: "2026-12-21", open: "09:30", close: "16:00" },
  ];
  constructor(public now: () => Date) {}
  private mark(sym: string) { const q = this.quotes.get(sym); return q ? (q.bp + q.ap) / 2 : this.pos.get(sym)?.price ?? 0; }
  private recompute() {
    let mv = 0; for (const [s, p] of this.pos) { p.price = this.mark(s); mv += p.qty * p.price; }
    this.acct.equity = (Number(this.acct.cash) + mv + this.otherValue).toFixed(2);
  }
  async account() { this.recompute(); return { ...this.acct }; }
  async clock() {
    const n = this.now(), d = n.toISOString().slice(0, 10), mins = n.getUTCHours() * 60 + n.getUTCMinutes();
    const derived = this.cal.some((s) => s.date === d) && mins >= 14 * 60 + 30 && mins < 21 * 60; // December: 09:30-16:00 ET = 14:30-21:00 UTC
    return { is_open: this.open ?? derived, timestamp: n.toISOString() };
  }
  async calendar() { return this.cal; }
  async positions() { this.recompute(); return [...this.pos].filter(([, p]) => p.qty > 0).map(([symbol, p]) => ({ symbol, qty: String(p.qty), avg_entry_price: String(p.avg), current_price: String(p.price), market_value: (p.qty * p.price).toFixed(2) })); }
  async orders() { return this.ord.map((o) => ({ ...o })); }
  async orderByClientId(id: string) { return this.ord.find((o) => o.client_order_id === id) ?? null; }
  async submitOrder(o: any) {
    if (this.postMode === "reject") throw new BrokerError("422 rejected", 422, false);
    if (this.ord.some((x) => x.client_order_id === o.client_order_id)) throw new BrokerError("422 client_order_id must be unique", 422, false);
    if (this.postMode === "timeout_lost") throw new BrokerError("network timeout", null, true);
    const ord = { id: `bo-${++this.seq}`, client_order_id: o.client_order_id, symbol: o.symbol, side: o.side, type: o.type, qty: o.qty, limit_price: o.limit_price ?? null, status: "new", filled_qty: "0", filled_avg_price: null, submitted_at: this.now().toISOString() };
    this.ord.push(ord);
    if (this.postMode === "timeout_accepted") throw new BrokerError("network timeout", null, true);
    return { ...ord };
  }
  async cancelOrder(id: string) { const o = this.ord.find((x) => x.id === id); if (o && !["filled", "canceled"].includes(o.status)) o.status = "canceled"; }
  async fills(_after: string, token?: string) { const i = token ? this.acts.findIndex((a) => a.id === token) + 1 : 0; return this.acts.slice(i, i + 100); }
  async assets() { return [{ symbol: "TSLA", name: "Tesla, Inc. Common Stock", tradable: true, status: "active", exchange: "NASDAQ" }, { symbol: "BA", name: "Boeing Company (The) Common Stock", tradable: true, status: "active", exchange: "NYSE" }]; }
  async asset(s: string) { return { symbol: s, tradable: true, status: "active", class: "us_equity", exchange: "NASDAQ", name: `${s} Inc. Common Stock` }; }
  async latestQuote(s: string) { const q = this.quotes.get(s); return q ? { bp: q.bp, ap: q.ap, t: this.now().toISOString() } : null; }
  async latestTrade() { return null; }
  async dailyBars() { return Array.from({ length: 20 }, (_, i) => ({ c: 100, v: 1_000_000 + i })); }
  async news() { return { news: this.news_, next_page_token: null }; }
  /** Simulate an execution (partial or full). Returns the activity id. */
  fill(orderId: string, qty: number, price: number, execId?: string) {
    const o = this.ord.find((x) => x.id === orderId)!;
    qty = Math.min(qty, Number(o.qty) - Number(o.filled_qty)); // a broker never fills beyond the order
    if (qty <= 0 || o.status === "canceled") return null;
    const id = execId ?? `ex-${++this.seq}`;
    if (this.acts.some((a) => a.id === id)) return id;
    this.acts.push({ id, order_id: o.id, symbol: o.symbol, side: o.side, qty: String(qty), price: String(price), transaction_time: this.now().toISOString() });
    const f = Number(o.filled_qty) + qty;
    o.filled_avg_price = String(price); o.filled_qty = String(f); o.status = f >= Number(o.qty) ? "filled" : "partially_filled";
    const p = this.pos.get(o.symbol) ?? { qty: 0, avg: 0, price };
    if (o.side === "buy") { p.avg = (p.avg * p.qty + price * qty) / (p.qty + qty); p.qty += qty; this.acct.cash = (Number(this.acct.cash) - qty * price).toFixed(2); }
    else { p.qty -= qty; this.acct.cash = (Number(this.acct.cash) + qty * price).toFixed(2); }
    this.pos.set(o.symbol, p);
    return id;
  }
}

export class FakeMail implements MailSource {
  uidValidity = 1n; msgs: FetchedMail[] = []; down = false; next = 1;
  add(raw: string, at: Date) { this.msgs.push({ uid: this.next++, raw: new TextEncoder().encode(raw), internalDate: at }); }
  async poll(sinceUid: number, v: bigint | null) {
    if (this.down) throw new Error("imap down");
    const reset = v !== null && v !== this.uidValidity;
    return { uidValidity: this.uidValidity, messages: this.msgs.filter((m) => reset || m.uid > sinceUid) };
  }
}

export function rawMail(o: { from: string; subject: string; body: string; auth?: string; id: string; date?: string }) {
  const auth = o.auth ?? `mx.google.com; dkim=pass header.i=@pg27.mesaschool.co; spf=pass smtp.mailfrom=${o.from}; dmarc=pass (p=NONE) header.from=pg27.mesaschool.co`;
  return [`Authentication-Results: ${auth}`, `From: Karthik <${o.from}>`, `To: student@gmail.com`, `Subject: ${o.subject}`, `Message-ID: <${o.id}@mail.gmail.com>`, `Date: ${o.date ?? "Tue, 15 Dec 2026 20:00:00 +0000"}`, "Content-Type: text/plain; charset=utf-8", "", o.body].join("\r\n");
}

export class FakeSmtp { sent: any[] = []; mode: "ok" | "drop_after_accept" | "fail" = "ok";
  send: Sender = async (m) => { if (this.mode === "fail") throw Object.assign(new Error("535 auth"), { responseCode: 535 }); this.sent.push(m); if (this.mode === "drop_after_accept") { this.mode = "ok"; throw new Error("socket closed"); } return { response: "250 OK", accepted: [m.to] }; };
  checkSent = async (id: string) => this.sent.some((m) => m.messageId === id);
}

/** Scripted model: picks an output by matching the input text. */
export function fakeModel(rules: { match: RegExp; out: (input: any) => any }[], calls: { n: number } = { n: 0 }): Generate {
  return async ({ input }) => {
    calls.n++;
    const i = JSON.parse(input);
    const text = i.text ?? (i.passages ?? []).map((p: any) => p.text).join(" ");
    const r = rules.find((x) => x.match.test(text));
    if (!r) throw Object.assign(new Error("no rule"), { status: 400 });
    return { text: JSON.stringify(r.out(i)), usage: { promptTokenCount: 1000, candidatesTokenCount: 500 } };
  };
}

export function fixtureDeps(db: Db, broker: FakeBroker, mail: FakeMail, smtp: FakeSmtp, gen: Generate, now: () => Date, owner = "w1", over: Record<string, string> = {}): Deps {
  const cfg = { ...loadConfig({ APP_MODE: "fixture" }), PILOT_START_ET: "2026-12-14", PILOT_END_ET: "2026-12-18", APP_MODE: "paper" as const, PAPER_ENABLED: true, EXPECTED_PAPER_ACCOUNT_ID: "acct-fixture", GMAIL_ADDRESS: "student@gmail.com", SEC_USER_AGENT: "test", GEMINI_MODEL: "fake", PUBLIC_APP_URL: "https://example.test", DAILY_HOSTING_USD: "0", DAILY_DATABASE_USD: "0", ...over } as any;
  return { db, env: "fixture", cfg, broker, mail, send: smtp.send, checkSent: smtp.checkSent, now, owner,
    model: { db, env: "fixture", model: "fake", generate: gen, price: { inputPerM: "2", outputPerM: "8", source: "synthetic", effectiveDate: "2026-12-15", version: "synthetic" } } };
}
