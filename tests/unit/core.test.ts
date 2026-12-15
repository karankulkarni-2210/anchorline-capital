import { describe, it, expect } from "vitest";
import { sizeBuy } from "../../src/risk/size.ts";
import { sourceWeight } from "../../src/learning/update.ts";
import { score } from "../../src/strategy/score.ts";
import { modelCost, sumCosts } from "../../src/accounting/costs.ts";
import { tickUp, usd } from "../../src/money.ts";

const base = { equity: 100000, cash: 100000, reservations: 0, feeCushion: 0, policyMinCash: 0, activeCapBps: 1000, heldQty: 0, conservativeMark: 0, outstandingBuyValue: 0, buyLimit: 101 };
describe("sizing (spec/execution.md)", () => {
  it("E=100k limit 101 -> 79", () => expect(sizeBuy(base).qty).toBe(79));
  it("C=5100 -> 0", () => { const r = sizeBuy({ ...base, cash: 5100 }); expect(r.qty).toBe(0); expect(r.veto).toBe("qty_below_one"); });
  it("10% cap limit 100 -> 80, 6% cap -> 54", () => {
    expect(sizeBuy({ ...base, buyLimit: 100 }).qty).toBe(80);
    expect(sizeBuy({ ...base, buyLimit: 100, activeCapBps: 600 }).qty).toBe(54);
  });
  it("cap can never exceed 10% even if policy says more", () => expect(sizeBuy({ ...base, buyLimit: 100, activeCapBps: 5000 }).qty).toBe(80));
  it("existing holding and outstanding buys reduce room", () => expect(sizeBuy({ ...base, buyLimit: 100, heldQty: 30, conservativeMark: 100, outstandingBuyValue: 1000 }).qty).toBe(40));
  it("nonpositive equity vetoes", () => expect(sizeBuy({ ...base, equity: 0 }).veto).toBe("nonpositive_equity"));
  it("property: never over-allocates", () => {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 5000; n++) {
      const i = { ...base, equity: 1000 + rnd() * 200000, cash: rnd() * 200000, reservations: rnd() * 50000, feeCushion: rnd() * 10, policyMinCash: rnd() * 5000, activeCapBps: Math.floor(rnd() * 1500), heldQty: Math.floor(rnd() * 100), conservativeMark: rnd() * 300, outstandingBuyValue: rnd() * 5000, buyLimit: 1 + rnd() * 500 };
      const r = sizeBuy(i);
      if (r.qty > 0) {
        const cost = r.qty * i.buyLimit, k = Math.min(0.1, i.activeCapBps / 10000), B = Math.max(0.05 * i.equity, i.policyMinCash, 1);
        expect(i.heldQty * i.conservativeMark + i.outstandingBuyValue + cost).toBeLessThanOrEqual(k * i.equity + 1e-6);
        expect(i.cash - i.reservations - i.feeCushion - cost).toBeGreaterThanOrEqual(B - 1e-6);
      }
    }
  });
});
describe("learning", () => {
  it("1.00 -> two losses 0.75 -> one win 0.8889", () => {
    expect(sourceWeight(0, 0).toNumber()).toBe(1);
    expect(sourceWeight(0, 2).toNumber()).toBe(0.75);
    expect(sourceWeight(1, 2).toFixed(4)).toBe("0.8889");
    expect(sourceWeight(50, 0).toNumber()).toBe(1.15);
    expect(sourceWeight(0, 50).toNumber()).toBe(0.65);
  });
});
describe("score", () => {
  it("base 90 at weight 0.75 = 67.5 fails; shadow passes", () => {
    const s = score({ materialEvent: true, primary: false, accountableReporting: true, ageHours: 2, corroborated: true, sourceWeight: 0.75 });
    expect(s.base).toBe(90); expect(s.adjusted.toNumber()).toBe(67.5); expect(s.verdict).toBe("skip"); expect(s.shadowVerdict).toBe("enter");
  });
  it("non-material never enters", () => expect(score({ materialEvent: false, primary: true, accountableReporting: false, ageHours: 1, corroborated: true, sourceWeight: 1.15 }).verdict).toBe("skip"));
});
describe("costs", () => {
  it("1000 in @ $2/M + 500 out @ $8/M = $0.006", () => expect(modelCost({ promptTokenCount: 1000, candidatesTokenCount: 500 }, { inputPerM: "2", outputPerM: "8", source: "synthetic", effectiveDate: "2026-12-15" }).toString()).toBe("0.006"));
  it("unknown is flagged not zero", () => { const s = sumCosts([{ category: "model", item: "x", amount_usd: "0.5", status: "actual" }, { category: "email", item: "gmail", amount_usd: null, status: "unknown" }]); expect(s.knownSubtotal).toBe("0.5"); expect(s.complete).toBe(false); });
});
describe("money", () => {
  it("tick and format", () => { expect(tickUp("101.001").toString()).toBe("101.01"); expect(usd("-12345.678")).toBe("−$12,345.68"); expect(usd(null)).toBe("unavailable"); });
});
