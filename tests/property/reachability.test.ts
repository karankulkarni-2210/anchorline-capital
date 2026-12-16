import { describe, it, expect } from "vitest";
import { score } from "../../src/strategy/score.ts";
import { newsRoute } from "../../src/strategy/route.ts";
import { sourceWeight } from "../../src/learning/update.ts";
import { toPassages } from "../../src/feeds/evidence.ts";
import { D } from "../../src/money.ts";

const P = toPassages("ACME Inc. (NASDAQ: ACME) raised its full-year revenue guidance to $5.2 billion from $4.8 billion today.");
const out = (category: any) => ({ eventId: "1", verdict: "candidate" as const, issuerId: "ACME", category, direction: "positive" as const, materialEvent: true, passageIds: ["P001"], quote: "raised its full-year revenue guidance to $5.2 billion", mechanism: "m", invalidation: "i", uncertainty: "u", reasonCode: "r" });
const all = (f: (x: any) => void) => { for (const m of [true, false]) for (const p of [true, false]) for (const a of [true, false]) for (const age of [1, 12]) for (const c of [true, false]) f({ materialEvent: m, primary: p, accountableReporting: a, ageHours: age, corroborated: c }); };

describe("reachability (production score/newsRoute)", () => {
  it("only guidance and regulatory can ever be scored; contract, earnings and other are rejected before scoring", () => {
    expect(newsRoute(out("guidance"), "ACME", P).route).toBe("proceed");
    expect(newsRoute(out("regulatory"), "ACME", P).route).toBe("proceed");
    expect(newsRoute(out("contract"), "ACME", P).reason).toBe("contract_threshold_unverified");
    expect(newsRoute(out("earnings"), "ACME", P).reason).toBe("not_material_event");
    expect(newsRoute(out("other"), "ACME", P).reason).toBe("not_material_event");
  });
  it("base score is at most 100 over every input combination, so any weight below 0.75 can never reach 75", () => {
    let max = 0; all((i) => { max = Math.max(max, score({ ...i, sourceWeight: 1 }).base); });
    expect(max).toBe(100);
    all((i) => expect(score({ ...i, sourceWeight: D("0.7499") }).verdict).toBe("skip"));
    expect(score({ materialEvent: true, primary: true, accountableReporting: false, ageHours: 1, corroborated: true, sourceWeight: D("0.75") }).verdict).toBe("enter"); // witness at the edge
  });
  it("learning deadlock: three straight losses (W=0) leave a source permanently unable to qualify", () => {
    expect(sourceWeight(0, 3).lt(0.75)).toBe(true);
    all((i) => expect(score({ ...i, sourceWeight: sourceWeight(0, 3) }).verdict).toBe("skip"));
  });
  it("witnesses: each reachable class enters through the real function", () => {
    const w = (primary: boolean, ageHours: number, corroborated: boolean) => score({ materialEvent: true, primary, accountableReporting: !primary, ageHours, corroborated, sourceWeight: 1 });
    expect(w(true, 1, false).adjusted.toNumber()).toBe(85);   // SEC, fresh, alone
    expect(w(true, 12, false).adjusted.toNumber()).toBe(75);  // SEC, 6–24 h, alone: exactly 75 passes
    expect(w(false, 1, false).adjusted.toNumber()).toBe(75);  // reporting/wire, fresh, alone
    expect(w(false, 12, false).verdict).toBe("skip");          // reporting/wire, 6–24 h, alone: 65
    expect(w(false, 12, true).verdict).toBe("enter");          // ... unless corroborated: 80
  });
});
