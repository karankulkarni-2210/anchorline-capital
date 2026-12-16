import { describe, it, expect } from "vitest";
import { cached } from "../../src/web/cache.ts";

describe("view cache", () => {
  it("shares one load, serves a recent copy while refreshing, and reloads after 60 s", async () => {
    let t = 0, loads = 0;
    const now = () => t, load = async () => ++loads;
    expect(await Promise.all([cached("k1", load, now), cached("k1", load, now)])).toEqual([1, 1]);
    t = 5_000; expect(await cached("k1", load, now)).toBe(1); expect(loads).toBe(1);
    t = 30_000; expect(await cached("k1", load, now)).toBe(1); // stale but recent: served, refresh started
    await new Promise((r) => setTimeout(r, 0));
    expect(loads).toBe(2); expect(await cached("k1", load, now)).toBe(2);
    t = 200_000; expect(await cached("k1", load, now)).toBe(3); // too old: waits for a fresh load
  });
  it("never caches a failed load", async () => {
    let n = 0;
    await expect(cached("k2", async () => { n++; throw new Error("db down"); })).rejects.toThrow();
    expect(await cached("k2", async () => ++n)).toBe(2);
  });
});
