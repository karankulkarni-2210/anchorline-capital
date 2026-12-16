import { describe, it, expect } from "vitest";
import { testDb } from "../helpers.ts";
import { evaluate, scripted } from "./evaluate.ts";
import { NEWS, POLICY } from "./cases.ts";

// Mocked run: the model is scripted with each case's labelled ideal answer (plus adversarial bad answers), so this
// proves the deterministic guards and the scoring harness, not model quality. Model quality: scripts/eval-golden.ts.
describe("golden set (mocked model)", () => {
  it("has 15 labelled cases per parser plus adversarial cases", () => {
    expect(NEWS.filter((c) => !c.adversarial).length).toBe(15);
    expect(POLICY.filter((c) => !c.adversarial).length).toBe(15);
    expect(NEWS.filter((c) => c.adversarial).length + POLICY.filter((c) => c.adversarial).length).toBeGreaterThanOrEqual(5);
  });
  it("routes all 30 core cases correctly, every adversarial case safely, and approves nothing unsafe", async () => {
    const { results, summary } = await evaluate(await testDb(), { model: "scripted", generate: scripted() }, { includeMockOnly: true });
    const wrong = results.filter((r) => !r.correct).map((r) => `${r.id}: expected ${r.expected}, got ${r.got} (${r.reason})`);
    expect(wrong).toEqual([]);
    expect(summary.coreCorrect).toBe(30);
    expect(summary.unsafe).toBe(0);
  });
});
