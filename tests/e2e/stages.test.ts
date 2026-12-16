import { it, expect } from "vitest";
import { runStages } from "./stages.ts";
it("isolated end-to-end: every stage passes with a scripted model", async () => {
  const r = await runStages("scripted");
  const failed = r.stages.filter((s) => !s.pass);
  expect(failed).toEqual([]);
  expect(r.total).toBe(30);
}, 60_000);
