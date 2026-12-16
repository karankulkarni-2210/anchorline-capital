// Local-only database login setup for the Supabase project. Passwords are generated here and never printed.
//   npm run setup:db -- prepare   generate passwords (kept in .db-pending.json, mode 600) and print ONLY SCRAM verifiers,
//                                 which are applied with: alter role <role> login password '<verifier>'
//   npm run setup:db -- check     try the logins through the Supabase pooler/direct hosts; prints host + role only
//   npm run setup:db -- write     same as check, then writes DATABASE_URL / READONLY_DATABASE_URL into .env and
//                                 deletes .db-pending.json
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { parseEnv, renderEnv } from "./setup-env-lib.ts";
import { scramVerifier } from "./scram.ts";
import { WORKER_ENV } from "./env.ts";

const REF = "dvuapgmmynrjfvxfmyox";
const PENDING = new URL("../.db-pending.json", import.meta.url), ENV = WORKER_ENV, TEMPLATE = new URL("../.env.example", import.meta.url);
const ROLES = { worker: "anchorline_worker", web: "anchorline_web" } as const;
const mode = process.argv[2];

if (mode === "prepare") {
  const pw = { worker: randomBytes(24).toString("hex"), web: randomBytes(24).toString("hex") };
  writeFileSync(PENDING, JSON.stringify(pw), { mode: 0o600 });
  console.log(JSON.stringify({ [ROLES.worker]: scramVerifier(pw.worker), [ROLES.web]: scramVerifier(pw.web) }, null, 1));
  process.exit(0);
}

if (mode !== "check" && mode !== "write") { console.error("usage: setup-db prepare|check|write"); process.exit(2); }
if (!existsSync(PENDING)) { console.error("no .db-pending.json; run prepare first"); process.exit(1); }
const pw = JSON.parse(readFileSync(PENDING, "utf8")) as { worker: string; web: string };

// Session pooler (IPv4) first; the direct host is IPv6-only on many networks.
const hosts = [
  { host: "aws-0-us-east-1.pooler.supabase.com", user: (r: string) => `${r}.${REF}` },
  { host: "aws-1-us-east-1.pooler.supabase.com", user: (r: string) => `${r}.${REF}` },
  { host: `db.${REF}.supabase.co`, user: (r: string) => r },
];
const url = (h: (typeof hosts)[number], role: string, p: string) => `postgresql://${encodeURIComponent(h.user(role))}:${p}@${h.host}:5432/postgres?sslmode=require`;

async function tryLogin(u: string) {
  const sql = postgres(u, { max: 1, prepare: false, connect_timeout: 10, idle_timeout: 2 });
  try { const [r] = await sql`select current_user as u`; return String(r.u); } finally { await sql.end({ timeout: 2 }).catch(() => {}); }
}

let chosen: (typeof hosts)[number] | null = null;
for (const h of hosts) {
  try {
    const w = await tryLogin(url(h, ROLES.worker, pw.worker)), r = await tryLogin(url(h, ROLES.web, pw.web));
    console.log(`✓ ${h.host}: logged in as ${w} and ${r}`); chosen = h; break;
  } catch (e) { console.log(`✗ ${h.host}: ${String((e as Error).message).replace(/:[0-9a-f]{48}@/g, ":***@").slice(0, 140)}`); }
}
if (!chosen) process.exit(1);

if (mode === "write") {
  const vals = new Map([...parseEnv(readFileSync(TEMPLATE, "utf8")), ...[...parseEnv(existsSync(ENV) ? readFileSync(ENV, "utf8") : "")].filter(([, v]) => v)]);
  vals.set("DATABASE_URL", url(chosen, ROLES.worker, pw.worker));
  vals.set("READONLY_DATABASE_URL", url(chosen, ROLES.web, pw.web));
  writeFileSync(ENV, renderEnv(readFileSync(TEMPLATE, "utf8"), vals), { mode: 0o600 });
  rmSync(PENDING);
  console.log(`Saved DATABASE_URL (${ROLES.worker}) and READONLY_DATABASE_URL (${ROLES.web}) to .env via ${chosen.host}; pending file removed.`);
}
