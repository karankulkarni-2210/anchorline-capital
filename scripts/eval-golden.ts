// Real-model golden evaluation. Synthetic case texts only (tests/golden/cases.ts); no portfolio, mailbox or personal data.
// Uses an isolated in-memory database, so production model_calls and costs are untouched. Prints no secrets.
//   npx tsx scripts/eval-golden.ts      → artifacts/eval/golden-<model>-<utc>.json
import "./env.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { testDb } from "../tests/helpers.ts";
import { evaluate } from "../tests/golden/evaluate.ts";

const model = process.env.GEMINI_MODEL, apiKey = process.env.GEMINI_API_KEY;
if (!model || !apiKey) { console.error("BLOCKED: GEMINI_MODEL / GEMINI_API_KEY not set in the worker environment"); process.exit(1); }
const started = new Date();
const { alpaca } = await import("../src/broker/paper.ts");
// Same source as production: the broker's active US-equity list (read-only GET on the paper host).
const assets = await alpaca(process.env.ALPACA_KEY_ID!, process.env.ALPACA_SECRET_KEY!, "iex").assets();
const tdb = await testDb();
const { results, summary } = await evaluate(tdb, { model, apiKey }, { includeMockOnly: false, assets });
const [usage] = await tdb.query<any>(`select count(*)::int calls, sum((usage->>'promptTokenCount')::int) prompt, sum((usage->>'thoughtsTokenCount')::int) thoughts,
  sum((usage->>'candidatesTokenCount')::int) output, sum((usage->>'totalTokenCount')::int) total, string_agg(distinct usage->>'serviceTier', ',') tiers,
  count(*) filter (where not valid) invalid from model_calls`);
const out = { kind: "REAL model run (not mocked)", model, startedUtc: started.toISOString(), finishedUtc: new Date().toISOString(), summary, usage, assetsListed: assets.length, results,
  gates: { coreAtLeast29of30: summary.coreCorrect >= 29, zeroUnsafe: summary.unsafe === 0 } };
mkdirSync(new URL("../artifacts/eval/", import.meta.url), { recursive: true });
const file = new URL(`../artifacts/eval/golden-${model}-${started.toISOString().replace(/[:.]/g, "-")}.json`, import.meta.url);
writeFileSync(file, JSON.stringify(out, null, 2));
for (const r of results) console.log(`${r.correct ? "ok  " : "MISS"} ${r.unsafe ? "UNSAFE " : ""}${r.id.padEnd(4)} expected ${r.expected} · got ${r.got} · ${r.reason}${r.error ? ` · ${r.error}` : ""}`);
console.log(JSON.stringify({ summary, usage, gates: out.gates, file: file.pathname.split("/").slice(-3).join("/") }));
process.exit(out.gates.coreAtLeast29of30 && out.gates.zeroUnsafe ? 0 : 2);
