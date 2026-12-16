// Reachability of the entry decision, computed by running the production score() and newsRoute() on witness inputs.
// Pure: no network, no database.   npx tsx scripts/reachability.ts > docs/strategy-reachability.matrix.md
import { score, SCORE_THRESHOLD } from "../src/strategy/score.ts";
import { newsRoute } from "../src/strategy/route.ts";
import { sourceWeight } from "../src/learning/update.ts";
import { toPassages } from "../src/feeds/evidence.ts";
import { D } from "../src/money.ts";

const TEXT = "ACME Inc. (NASDAQ: ACME) raised its full-year revenue guidance to $5.2 billion from $4.8 billion today.";
const P = toPassages(TEXT);
const cats = ["guidance", "regulatory", "contract", "earnings", "other"] as const;
const sources = [{ id: "SEC 8-K (sec:edgar)", primary: true, acc: false }, { id: "Verified wire release (wire:*)", primary: false, acc: true }, { id: "Benzinga reporting", primary: false, acc: true }];
const weights = [["neutral 1.0000", sourceWeight(0, 0)], ["1 loss 0.8571", sourceWeight(0, 1)], ["2 losses 0.7500", sourceWeight(0, 2)], ["3 losses 0.6667", sourceWeight(0, 3)], ["floor 0.65", D("0.65")]] as const;
const rows: string[] = [];
rows.push("| Catalyst | Source | Fresh ≤6h | Corroborated | Base | Weight | Adjusted | ≥75 | Blocking condition |", "|---|---|---|---|---|---|---|---|---|");
for (const cat of cats) {
  const out = { eventId: "1", verdict: "candidate" as const, issuerId: "ACME", category: cat, direction: "positive" as const, materialEvent: true, passageIds: ["P001"], quote: "raised its full-year revenue guidance to $5.2 billion", mechanism: "m", invalidation: "i", uncertainty: "u", reasonCode: "r" };
  const r = newsRoute(out, "ACME", P);
  for (const s of sources) for (const fresh of [true, false]) for (const corro of [false, true]) {
    if (!r.material) { rows.push(`| ${cat} | ${s.id} | ${fresh ? "yes" : "no"} | ${corro ? "yes" : "no"} | — | any | — | **no** | route: ${r.reason} (never scored) |`); continue; }
    for (const [wl, w] of weights) {
      const sc = score({ materialEvent: true, primary: s.primary, accountableReporting: s.acc, ageHours: fresh ? 2 : 12, corroborated: corro, sourceWeight: w });
      const need = D(SCORE_THRESHOLD).div(sc.base);
      rows.push(`| ${cat} | ${s.id} | ${fresh ? "yes" : "no"} | ${corro ? "yes" : "no"} | ${sc.base} | ${wl} | ${sc.adjusted.toFixed(4)} | ${sc.verdict === "enter" ? "**yes**" : "no"} | ${sc.verdict === "enter" ? "—" : `needs weight ≥ ${need.toFixed(4)}`} |`);
    }
  }
}
console.log(rows.join("\n"));
