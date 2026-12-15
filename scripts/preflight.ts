import "./env.ts";
import { writeFileSync, mkdirSync } from "node:fs";
import { loadConfig, redact, scrub, missingForPaper } from "../src/config.ts";
import { alpaca } from "../src/broker/paper.ts";
import { connect } from "../src/db/postgres.ts";
import { GoogleGenAI } from "@google/genai";
import { callModel } from "../src/ai/gemini.ts";
import { NEWS_SYSTEM, NEWS_JSON_SCHEMA, NewsOut, POLICY_SYSTEM, POLICY_JSON_SCHEMA, PolicyOut } from "../src/ai/schemas.ts";
import { DEFAULT_POLICY, FIELDS } from "../src/policy/reducer.ts";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import type { Db } from "../src/db/index.ts";

// Read-only proof of access. Places no orders, sends no mail, changes nothing at the broker.
process.env.ALLOW_FIXTURE_WITH_SECRETS = "preflight";
const cfg = loadConfig(process.env);
const results: { probe: string; status: "PASS" | "FAIL" | "BLOCKED"; detail: string }[] = [];
async function probe(name: string, needs: (keyof typeof cfg)[], fn: () => Promise<string>) {
  const missing = needs.filter((k) => !cfg[k]);
  if (missing.length) { results.push({ probe: name, status: "BLOCKED", detail: `missing ${missing.join(", ")}` }); return; }
  try { results.push({ probe: name, status: "PASS", detail: scrub(await fn(), cfg).slice(0, 300) }); }
  catch (e: any) { results.push({ probe: name, status: "FAIL", detail: scrub(String(e?.message ?? e), cfg).slice(0, 300) }); }
}
const A = ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY"] as (keyof typeof cfg)[];
const b = cfg.ALPACA_KEY_ID ? alpaca(cfg.ALPACA_KEY_ID, cfg.ALPACA_SECRET_KEY!, cfg.ALPACA_DATA_FEED) : null;
await probe("broker.account_id_matches_expected_paper", [...A, "EXPECTED_PAPER_ACCOUNT_ID"], async () => { const a = await b!.account(); if (a.id !== cfg.EXPECTED_PAPER_ACCOUNT_ID && a.account_number !== cfg.EXPECTED_PAPER_ACCOUNT_ID) throw new Error(`account id …${String(a.id).slice(-4)} != expected`); return `status=${a.status} equity=${a.equity} cash=${a.cash} trading_blocked=${a.trading_blocked} account …${String(a.account_number).slice(-4)}`; });
await probe("broker.clock", A, async () => JSON.stringify(await b!.clock()));
await probe("broker.calendar", A, async () => { const c = await b!.calendar(cfg.PILOT_START_ET, cfg.PILOT_END_ET); return c.map((s: any) => `${s.date} ${s.open}-${s.close}`).join(", "); });
await probe("broker.positions", A, async () => `${(await b!.positions()).length} positions`);
await probe("broker.orders", A, async () => `${(await b!.orders({ status: "all", limit: "500", after: "2026-12-01T00:00:00Z" })).length} orders since Dec 1`);
await probe("broker.fills", A, async () => `${(await b!.fills("2026-12-01T00:00:00Z")).length} fills since Dec 1`);
await probe("data.news", A, async () => { const n = await b!.news({ limit: "3", start: new Date(Date.now() - 86400000).toISOString() }); return n.news.map((x: any) => `${x.source}:${x.symbols.join("/")}:${x.headline.slice(0, 50)}`).join(" | "); });
await probe("data.quote_AAPL", A, async () => JSON.stringify(await b!.latestQuote("AAPL")));
await probe("data.sip_daily_bars_AAPL", A, async () => `${(await b!.dailyBars("AAPL", "2026-11-01", "2026-12-12")).length} bars`);
await probe("sec.sample_filing", ["SEC_USER_AGENT"], async () => { const r = await fetch("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&count=10&output=atom", { headers: { "user-agent": cfg.SEC_USER_AGENT! } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); const x = await r.text(); return (x.match(/<title>8-K[^<]+/g) ?? []).slice(0, 2).join(" | "); });
await probe("model.list_stable_flash", ["GEMINI_API_KEY"], async () => { const ai = new GoogleGenAI({ apiKey: cfg.GEMINI_API_KEY! }); const names: string[] = []; for await (const m of await ai.models.list()) { const n = String(m.name).replace("models/", ""); if (/flash/.test(n) && !/preview|exp|lite|image|tts|live|audio|thinking/.test(n) && (m.supportedActions ?? []).includes("generateContent")) names.push(n); } return names.join(", "); });
let pdb: { db: Db; end: () => Promise<void> } | null = null;
await probe("db.connect", ["DATABASE_URL"], async () => { pdb = connect(cfg.DATABASE_URL!); const r = await pdb.db.query("select version() v, (select count(*) from schema_migrations) m"); return `${String(r[0].v).slice(0, 30)} migrations=${r[0].m}`; });
const memo: any[] = [];
const mem: Db = { query: async (t, p) => { if (/^select \* from model_calls/.test(t)) return []; if (/^insert into model_calls/.test(t)) { memo.push(p); return [{ id: memo.length }] as any; } return []; }, tx: (fn) => fn(mem) };
await probe("model.news_schema_synthetic", ["GEMINI_API_KEY", "GEMINI_MODEL"], async () => { const r = await callModel({ db: mem, env: "probe", apiKey: cfg.GEMINI_API_KEY, model: cfg.GEMINI_MODEL }, "probe", "news-v1", NEWS_SYSTEM, { eventId: "syn-1", publishedAt: new Date().toISOString(), permittedIssuers: [{ id: "ACME", name: "Acme Corp" }], text: "Acme Corp raises FY revenue guidance from $90m to $100m, citing stronger orders." }, NEWS_JSON_SCHEMA, NewsOut); if (!r.output) throw new Error(`invalid: ${r.error}`); return JSON.stringify(r.output).slice(0, 200) + ` usage=${JSON.stringify(memo.at(-1)?.[9] ?? "")}`; });
await probe("model.policy_schema_synthetic", ["GEMINI_API_KEY", "GEMINI_MODEL"], async () => { const r = await callModel({ db: mem, env: "probe", apiKey: cfg.GEMINI_API_KEY, model: cfg.GEMINI_MODEL }, "probe", "policy-v1", POLICY_SYSTEM, { messageId: "syn-2", receivedAt: new Date().toISOString(), activePolicy: DEFAULT_POLICY, allowedFields: FIELDS, knownSecurities: [], text: "From now on cap each name at 6%." }, POLICY_JSON_SCHEMA, PolicyOut); if (!r.output) throw new Error(`invalid: ${r.error}`); return JSON.stringify(r.output).slice(0, 200); });
const G = ["GMAIL_ADDRESS", "GOOGLE_APP_PASSWORD"] as (keyof typeof cfg)[];
await probe("gmail.smtp_verify", G, async () => { const t = nodemailer.createTransport({ host: cfg.SMTP_HOST, port: cfg.SMTP_PORT, secure: true, auth: { user: cfg.GMAIL_ADDRESS!, pass: cfg.GOOGLE_APP_PASSWORD! } }); await t.verify(); return "SMTP login ok on 465 (no message sent)"; });
await probe("gmail.imap_read", G, async () => { const c = new ImapFlow({ host: cfg.IMAP_HOST, port: cfg.IMAP_PORT, secure: true, auth: { user: cfg.GMAIL_ADDRESS!, pass: cfg.GOOGLE_APP_PASSWORD! }, logger: false }); await c.connect(); const box = await c.mailboxOpen("INBOX", { readOnly: true }); const s = await c.status("[Gmail]/Sent Mail", { messages: true }).catch(() => null); await c.logout(); return `INBOX uidValidity=${box.uidValidity} exists=${box.exists}; Sent folder ${s ? "readable" : "not found"}`; });
if (pdb) await (pdb as any).end();
const baseline = { at: new Date().toISOString(), mode: cfg.APP_MODE, paperEnabled: cfg.PAPER_ENABLED, missingForPaper: missingForPaper(cfg), config: redact(cfg), results };
mkdirSync(new URL("../artifacts/", import.meta.url), { recursive: true });
writeFileSync(new URL(`../artifacts/preflight-${baseline.at.replace(/[:.]/g, "-")}.json`, import.meta.url), JSON.stringify(baseline, null, 2));
for (const r of results) console.log(`${r.status.padEnd(7)} ${r.probe}: ${r.detail}`);
console.log(`missing for paper mode: ${baseline.missingForPaper.join(", ") || "none"}`);
process.exit(results.some((r) => r.status === "FAIL") ? 1 : 0);
