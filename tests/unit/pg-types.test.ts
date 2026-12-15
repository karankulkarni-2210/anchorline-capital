import { describe, it, expect } from "vitest";
import { pgTypes } from "../../src/db/postgres.ts";

describe("postgres.js json serializer", () => {
  it("passes pre-encoded JSON through and encodes objects once (no double-encoded jsonb strings)", () => {
    const s = pgTypes.json.serialize;
    expect(s('{"maxWeightBps":1000}')).toBe('{"maxWeightBps":1000}');
    expect(s({ maxWeightBps: 1000 })).toBe('{"maxWeightBps":1000}');
    expect(JSON.parse(s(JSON.stringify([{ symbol: "ACME" }])))).toEqual([{ symbol: "ACME" }]);
  });
});
