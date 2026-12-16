// Real-model end-to-end stage proof. Real Gemini only; broker, mailbox, SMTP and web pages are fakes and the database
// is in-memory, so no order reaches Alpaca, no mail is sent, and pilot records are untouched. Prints no secrets.
//   npx tsx scripts/e2e-stages.ts   → artifacts/e2e/stages-<model>-<utc>.json
import "./env.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { runStages } from "../tests/e2e/stages.ts";
const model = process.env.GEMINI_MODEL, apiKey = process.env.GEMINI_API_KEY;
if (!model || !apiKey) { console.error("BLOCKED: GEMINI_MODEL / GEMINI_API_KEY not set"); process.exit(1); }
const started = new Date();
const r = await runStages({ apiKey, model });
const out = { kind: "REAL model, isolated broker/email/web (no Alpaca orders, no mail sent)", model, startedUtc: started.toISOString(), finishedUtc: new Date().toISOString(), ...r };
mkdirSync(new URL("../artifacts/e2e/", import.meta.url), { recursive: true });
const file = new URL(`../artifacts/e2e/stages-${model}-${started.toISOString().replace(/[:.]/g, "-")}.json`, import.meta.url);
writeFileSync(file, JSON.stringify(out, null, 2));
for (const s of r.stages) console.log(`${s.pass ? "PASS" : "FAIL"} ${String(s.n).padStart(2)} ${s.name}${s.pass ? "" : ` · ${s.evidence.slice(0, 160)}`}`);
console.log(`${r.passed}/${r.total} · ${file.pathname.split("/").slice(-3).join("/")}`);
process.exit(r.passed === r.total ? 0 : 2);
