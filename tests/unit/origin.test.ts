import { describe, it, expect } from "vitest";
import { originOf } from "../../src/feeds/alpaca.ts";
import { effectiveAt, DEFAULT_POLICY, WIRE_SOURCES } from "../../src/policy/reducer.ts";

describe("news origin and the wire-source rule (16 Dec)", () => {
  it("identifies issuer press-release wires by the article host, everything else by publisher", () => {
    expect(originOf("https://www.prnewswire.com/news-releases/x.html", "fiscal.ai")).toBe("wire:prnewswire");
    expect(originOf("https://www.globenewswire.com/news-release/2026/12/16/1/0/en/x.html", "fiscal.ai")).toBe("wire:globenewswire");
    expect(originOf("https://www.marketscreener.com/news/x", "fiscal.ai")).toBe("alpaca:fiscal.ai");
    expect(originOf("https://prnewswire.com.evil.example/x", "fiscal.ai")).toBe("alpaca:fiscal.ai");
    expect(originOf("not a url", "Benzinga")).toBe("alpaca:benzinga");
  });
  it("version 1 keeps its original sources; an appended version 2 adds the wires from its effective time only", () => {
    const v1 = { id: 1, version: 1, diff: [], effective_from: "2026-12-14T00:00:00Z", expires_at: null, status: "active" } as any;
    const v2 = { id: 2, version: 2, diff: [{ field: "allowedSources", operator: "add", value: [...WIRE_SOURCES], unit: "source", quote: "x" }], effective_from: "2026-12-16T16:40:00Z", expires_at: null, status: "active" } as any;
    expect(effectiveAt([v1, v2], new Date("2026-12-16T16:00:00Z")).params.allowedSources).toEqual(DEFAULT_POLICY.allowedSources);
    const after = effectiveAt([v1, v2], new Date("2026-12-16T17:00:00Z"));
    expect(after.params.allowedSources).toEqual(["sec:edgar", "alpaca:benzinga", ...WIRE_SOURCES]);
    expect(after.appliedIds).toEqual([1, 2]);
    expect(after.params.maxWeightBps).toBe(1000);
  });
});
