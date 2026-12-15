import { describe, it, expect } from "vitest";
import { applyPatch, DEFAULT_POLICY, effectiveAt, parseWhen } from "../../src/policy/reducer.ts";

const cap6 = { field: "maxWeightBps", operator: "set", value: 6, unit: "percent", quote: "cap each name at 6%" } as const;
const sessions = [
  { sessionDate: "2026-12-16", openUtc: new Date("2026-12-16T14:30:00Z"), closeUtc: new Date("2026-12-16T21:00:00Z") },
  { sessionDate: "2026-12-17", openUtc: new Date("2026-12-17T14:30:00Z"), closeUtc: new Date("2026-12-17T21:00:00Z") },
];
describe("policy reducer", () => {
  it("6% cap -> 600 bps", () => expect(applyPatch(DEFAULT_POLICY, [cap6 as any]).maxWeightBps).toBe(600));
  it("rejects cap above 10% atomically, even with a valid op in the same patch", () => {
    expect(() => applyPatch(DEFAULT_POLICY, [{ field: "minCashUsd", operator: "set", value: 1000, unit: "usd", quote: "x" }, { ...cap6, value: 25 } as any])).toThrow();
  });
  it("rejects holding longer than 3 sessions and missing units", () => {
    expect(() => applyPatch(DEFAULT_POLICY, [{ field: "maxHoldingSessions", operator: "set", value: 5, unit: "sessions", quote: "x" }])).toThrow();
    expect(() => applyPatch(DEFAULT_POLICY, [{ field: "minCashUsd", operator: "set", value: 5, unit: "percent", quote: "x" }])).toThrow();
  });
  it("rejects unknown fields (account/recipient)", () => expect(() => applyPatch(DEFAULT_POLICY, [{ field: "recipient", operator: "set", value: "a@b.c", unit: "none", quote: "x" } as any])).toThrow());
  it("symbol exclusion add/remove", () => {
    const p = applyPatch(DEFAULT_POLICY, [{ field: "excludedSymbols", operator: "add", value: ["tsla", "NVDA"], unit: "symbol", quote: "no tsla or nvda" }]);
    expect(p.excludedSymbols).toEqual(["TSLA", "NVDA"]);
    expect(applyPatch(p, [{ field: "excludedSymbols", operator: "remove", value: "TSLA", unit: "symbol", quote: "tsla ok again" }]).excludedSymbols).toEqual(["NVDA"]);
  });
  it("overlapping intervals: temporary pause expires, later permanent cap persists", () => {
    const v = [
      { id: 1, version: 1, diff: [], effective_from: "2026-12-14T00:00:00Z", expires_at: null, status: "active" },
      { id: 2, version: 2, diff: [{ field: "entriesPaused", operator: "set", value: true, unit: "boolean", quote: "pause until Dec 16" }], effective_from: "2026-12-15T12:00:00Z", expires_at: "2026-12-16T21:00:00Z", status: "active" },
      { id: 3, version: 3, diff: [cap6], effective_from: "2026-12-16T15:00:00Z", expires_at: null, status: "active" },
    ] as any;
    const mid = effectiveAt(v, new Date("2026-12-16T16:00:00Z"));
    expect(mid.params.entriesPaused).toBe(true); expect(mid.params.maxWeightBps).toBe(600); expect(mid.appliedIds).toEqual([1, 2, 3]);
    const after = effectiveAt(v, new Date("2026-12-17T15:00:00Z"));
    expect(after.params.entriesPaused).toBe(false); expect(after.params.maxWeightBps).toBe(600);
  });
  it("dates: immediate, until, unknown", () => {
    const r = new Date("2026-12-15T20:00:00Z");
    expect(parseWhen("", r, sessions)).toBeNull();
    expect(parseWhen("until Dec 16", r, sessions)?.toISOString()).toBe("2026-12-16T21:00:00.000Z");
    expect(parseWhen("from 2026-12-17", r, sessions)?.toISOString()).toBe("2026-12-17T14:30:00.000Z");
    expect(parseWhen("sometime soon", r, sessions)).toBeUndefined();
  });
});
