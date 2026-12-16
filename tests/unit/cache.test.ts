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

describe("database outage on the dashboard (16 Dec CONNECT_TIMEOUT, digest 872251051)", () => {
  it("a failed load serves the last good copy marked degraded with its time, and is not cached", async () => {
    let t = 0, down = false; const now = () => t;
    const load = async () => { if (down) throw Object.assign(new Error("write CONNECT_TIMEOUT"), { code: "CONNECT_TIMEOUT" }); return { equity: "100000" }; };
    expect(await cached("k3", load, now)).toEqual({ equity: "100000" });
    t = 200_000; down = true;
    const v: any = await cached("k3", load, now);
    expect(v.equity).toBe("100000"); expect(v.degraded.reason).toBe("CONNECT_TIMEOUT"); expect(v.degraded.lastGoodUtc).toBe(new Date(0).toISOString());
    down = false; expect((await cached("k3", load, now) as any).degraded).toBeUndefined(); // recovers on the next request
  });
  it("with no last good copy the error surfaces to the page, which renders an unavailable state", async () => {
    await expect(cached("k4", async () => { throw Object.assign(new Error("x"), { code: "CONNECT_TIMEOUT" }); })).rejects.toThrow();
  });
});

describe("diagnostics (V4 phase 2)", async () => {
  const { diag } = await import("../../src/web/cache.ts");
  it("logs category, recovery and revision without leaking the error message", () => {
    const lines: string[] = []; const orig = console.error; console.error = (s: string) => lines.push(s);
    try { diag("desk", Object.assign(new Error("password=hunter2 host=db.internal"), { code: "CONNECT_TIMEOUT" }), 12000, "served_last_good"); } finally { console.error = orig; }
    const j = JSON.parse(lines[0]);
    expect(j).toMatchObject({ evt: "dashboard_load_failed", view: "desk", category: "timeout", recovery: "served_last_good", dependency: "postgres" });
    expect(lines[0]).not.toMatch(/hunter2|db\.internal/);
  });
});
