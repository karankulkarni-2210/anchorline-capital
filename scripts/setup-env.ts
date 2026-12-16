// Interactive, local-only .env setup. Secrets are typed with hidden input and written straight to .env (mode 600).
// Nothing is printed except key names and masked tails. Run: npm run setup:env
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import * as readline from "node:readline/promises";
import { parseEnv, renderEnv, checks, normalize, mask } from "./setup-env-lib.ts";
import { WORKER_ENV as ENV } from "./env.ts";

const TEMPLATE = new URL("../.env.example", import.meta.url);
// Template defaults first (SMTP/IMAP hosts, squad address, feed), then whatever .env already holds.
const vals = new Map([...parseEnv(readFileSync(TEMPLATE, "utf8")), ...[...parseEnv(existsSync(ENV) ? readFileSync(ENV, "utf8") : "")].filter(([, v]) => v)]);

// Non-interactive: npm run setup:env -- --set KEY=value  (only non-secret settings; secrets go through the prompts)
const SETTABLE = new Set(["GEMINI_MODEL", "APP_MODE", "PAPER_ENABLED", "PUBLIC_APP_URL", "MODEL_PRICE_CONFIG_PATH"]);
if (process.argv[2] === "--set") {
  const [k, ...rest] = String(process.argv[3] ?? "").split("="); const v = rest.join("=");
  if (!SETTABLE.has(k) || !v) { console.error(`--set accepts KEY=value for: ${[...SETTABLE].join(", ")}`); process.exit(2); }
  vals.set(k, v);
  writeFileSync(ENV, renderEnv(readFileSync(TEMPLATE, "utf8"), vals), { mode: 0o600 }); chmodSync(ENV, 0o600);
  console.log(`Set ${k}=${v}`); process.exit(0);
}

let muted = false;
const out = new Writable({ write(c, _e, cb) { if (!muted) process.stdout.write(c); cb(); } });
const rl = readline.createInterface({ input: process.stdin, output: out, terminal: true });

async function ask(key: string, label: string, hidden: boolean, fallback?: string) {
  const cur = vals.get(key) || fallback || "";
  for (;;) {
    process.stdout.write(`\n${label}\n  ${key} ${cur ? `[currently ${hidden ? mask(cur) : cur}; Enter keeps it]` : "[empty]"}: `);
    muted = hidden; let v = (await rl.question("")).trim(); muted = false;
    if (hidden) process.stdout.write("\n");
    if (!v) { if (cur) { vals.set(key, cur); return; } console.log("  Required."); continue; }
    v = v.replace(/^["']|["']$/g, "");
    v = normalize[key]?.(v) ?? v;
    const err = checks[key]?.(v);
    if (err) { console.log(`  ✗ ${err}`); continue; }
    vals.set(key, v); console.log(`  ✓ saved ${hidden ? mask(v) : v}`); return;
  }
}

console.log("Anchorline .env setup. Values stay on this Mac; hidden fields do not echo. Ctrl-C aborts without saving.");
await ask("ALPACA_KEY_ID", "1/6 Alpaca PAPER key ID (dashboard switched to Paper → API Keys).", true);
await ask("ALPACA_SECRET_KEY", "2/6 Alpaca PAPER secret key.", true);
await ask("GEMINI_API_KEY", "3/6 Gemini API key (aistudio.google.com/apikey).", true);
await ask("GMAIL_ADDRESS", "4/6 Your own dedicated Gmail address (not the squad address).", false);
await ask("GOOGLE_APP_PASSWORD", "5/6 Google App Password for that Gmail (16 letters; spaces OK).", true);
await ask("DATABASE_URL", "6/6 Supabase Postgres URL: Connect → Session pooler, with your DB password filled in.", true);
await ask("SEC_USER_AGENT", "SEC requires an app name and a contact email you monitor. Enter to accept the suggestion.", false, `Anchorline Capital paper pilot ${vals.get("GMAIL_ADDRESS")}`);

// Generated or fixed values the student does not need to fetch.
if (!vals.get("SESSION_SECRET")) vals.set("SESSION_SECRET", randomBytes(32).toString("hex"));
vals.set("PILOT_START_ET", "2026-12-16"); vals.set("PILOT_END_ET", "2026-12-20");
if (!vals.get("PUBLIC_APP_URL")) vals.set("PUBLIC_APP_URL", "http://127.0.0.1:3100/review");
if (!vals.get("APP_MODE")) vals.set("APP_MODE", "fixture"); // switched to paper only after preflight passes
if (!vals.get("PAPER_ENABLED")) vals.set("PAPER_ENABLED", "false");

// Pin the paper account from the paper endpoint itself (the only trading host this app allows).
process.stdout.write("\nAsking Alpaca's paper server for your paper account number… ");
try {
  const r = await fetch("https://paper-api.alpaca.markets/v2/account", { redirect: "error", signal: AbortSignal.timeout(15000), headers: { "APCA-API-KEY-ID": vals.get("ALPACA_KEY_ID")!, "APCA-API-SECRET-KEY": vals.get("ALPACA_SECRET_KEY")! } });
  if (r.status === 401 || r.status === 403) console.log("✗ the paper server rejected these keys. Check they are PAPER keys and retype them (run this again).");
  else if (!r.ok) console.log(`✗ HTTP ${r.status}. Run this again later; nothing else is affected.`);
  else {
    const a = (await r.json()) as { account_number?: string; status?: string };
    if (!a.account_number?.startsWith("PA")) console.log("✗ the account number does not look like a paper account (PA…). Not saved.");
    else { vals.set("EXPECTED_PAPER_ACCOUNT_ID", a.account_number); console.log(`✓ ${mask(a.account_number)} (status ${a.status}) saved`); }
  }
} catch (e) { console.log(`✗ could not reach Alpaca (${(e as Error).name}). Run this again when online.`); }

writeFileSync(ENV, renderEnv(readFileSync(TEMPLATE, "utf8"), vals), { mode: 0o600 });
chmodSync(ENV, 0o600);
const required = ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "EXPECTED_PAPER_ACCOUNT_ID", "GEMINI_API_KEY", "GMAIL_ADDRESS", "GOOGLE_APP_PASSWORD", "DATABASE_URL", "SEC_USER_AGENT", "SESSION_SECRET"];
console.log(`\nSaved .env (owner-only). Set: ${required.filter((k) => vals.get(k)).join(", ")}`);
const missing = required.filter((k) => !vals.get(k));
console.log(missing.length ? `Still missing: ${missing.join(", ")}` : "All required values are set. Tell Claude to run the preflight.");
rl.close();
