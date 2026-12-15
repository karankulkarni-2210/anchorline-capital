import { describe, it, expect } from "vitest";
import { every } from "../../src/loop.ts";

describe("every()", () => {
  it("never overlaps a slow tick, survives errors, and stops after the running tick finishes", async () => {
    let running = 0, maxRunning = 0, calls = 0, errors = 0;
    const stop = new AbortController();
    const done = every(5, async () => {
      running++; maxRunning = Math.max(maxRunning, running); calls++;
      await new Promise((r) => setTimeout(r, 20)); // slower than the 5 ms period
      running--;
      if (calls === 2) throw new Error("boom");
      if (calls === 4) stop.abort(); // abort mid-run: loop must finish this tick and resolve
    }, () => errors++, stop.signal);
    await done;
    expect(maxRunning).toBe(1);
    expect(errors).toBe(1);
    expect(calls).toBe(4);
    expect(running).toBe(0);
  });

  it("resolves promptly when aborted while waiting for the next tick", async () => {
    const stop = new AbortController(); let calls = 0;
    const done = every(60_000, async () => { calls++; }, () => {}, stop.signal);
    await new Promise((r) => setTimeout(r, 10));
    stop.abort();
    await done;
    expect(calls).toBe(1);
  });
});
