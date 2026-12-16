import { describe, it, expect } from "vitest";
import { sourceWeight } from "../../src/learning/update.ts";
import { score, SCORE_THRESHOLD } from "../../src/strategy/score.ts";

// V3 learning-loop proof: the same source after loss, loss, win; the same base-90 candidate re-scored each time.
describe("learning sequence (deterministic, no broker)", () => {
  const candidate = { materialEvent: true, primary: false, accountableReporting: true, ageHours: 2, corroborated: true }; // 40+15+20+15 = 90
  const steps = [[0, 0, "1.0000"], [0, 1, "0.8571"], [0, 2, "0.7500"], [1, 2, "0.8889"]] as const;
  it("weight 1.0 → 0.8571 → 0.75 → 0.8889 and the candidate goes 90 → fail at 67.5 → pass at 80", () => {
    const out = steps.map(([w, l, expected]) => {
      const wt = sourceWeight(w, l);
      expect(wt.toFixed(4)).toBe(expected);
      const s = score({ ...candidate, sourceWeight: wt });
      expect(s.base).toBe(90);
      return { adjusted: s.adjusted.toFixed(1), verdict: s.verdict, shadow: s.shadowVerdict };
    });
    expect(out.map((o) => o.adjusted)).toEqual(["90.0", "77.1", "67.5", "80.0"]);
    expect(out.map((o) => o.verdict)).toEqual(["enter", "enter", "skip", "enter"]);
    expect(out.every((o) => o.shadow === "enter")).toBe(true); // frozen weight-1 shadow never moves
    expect(SCORE_THRESHOLD).toBe(75);
  });
  it("weight is clamped to [0.65, 1.15]", () => {
    expect(sourceWeight(0, 50).toFixed(2)).toBe("0.65"); expect(sourceWeight(50, 0).toFixed(2)).toBe("1.15");
  });
});
