import { describe, it, expect } from "vitest";
import { monotonePath } from "../../src/web/curve.ts";

// Every bezier control point must stay within its segment's y-range, so the smoothed line never shows an equity
// value higher or lower than the reconciled observations around it.
describe("monotonePath", () => {
  it("never overshoots the observed values", () => {
    const px = [0, 10, 20, 30, 40, 50], py = [100, 40, 45, 200, 190, 190];
    const nums = monotonePath(px, py).replace(/^M[^C]+/, "").split("C").filter(Boolean).map((c) => c.trim().split(/[ ,]+/).map(Number));
    nums.forEach((c, i) => {
      const lo = Math.min(py[i], py[i + 1]) - 1e-6, hi = Math.max(py[i], py[i + 1]) + 1e-6;
      for (const y of [c[1], c[3], c[5]]) { expect(y).toBeGreaterThanOrEqual(lo); expect(y).toBeLessThanOrEqual(hi); }
    });
  });
  it("handles one and two points", () => {
    expect(monotonePath([5], [7])).toBe("M5,7");
    expect(monotonePath([0, 10], [0, 10])).toMatch(/^M0\.0,0\.0C/);
  });
});
