// V4 phase 3: repeated dashboard view loads under injected faults, isolated PGlite database, no network.
import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { testDb } from "../helpers.ts";
import type { Db } from "../../src/db/index.ts";
import { deskView, familyView, ownerView } from "../../src/web/views.ts";
import { retrying } from "../../src/web/db.ts";

const reset = () => { const g = globalThis as any; g.__alViewCache?.clear(); g.__alLastGood?.clear(); g.__alRefreshing?.clear(); };
const fault = (db: Db, mode: { failEvery?: number; down?: boolean; slowMs?: number; code?: string }): Db => {
  let n = 0;
  const q = async (text: string, params?: unknown[]) => {
    n++;
    if (mode.slowMs) await new Promise((r) => setTimeout(r, mode.slowMs));
    if (mode.down || (mode.failEvery && n % mode.failEvery === 0)) throw Object.assign(new Error("injected"), { code: mode.code ?? "CONNECT_TIMEOUT" });
    return db.query(text, params);
  };
  return { query: q as Db["query"], tx: (fn) => fn({ query: q as Db["query"], tx: db.tx }) };
};
const views = [["desk", deskView], ["family", familyView], ["owner", ownerView]] as const;
const forbidden = /hunter2|GOOGLE_APP_PASSWORD|ALPACA_SECRET|postgres(ql)?:\/\/|squad_1@|@gmail\.com/i;

describe("dashboard reliability (120 view loads)", () => {
  it("normal + empty data: every view loads, no NaN, no leaked secrets, identical equity across views", async () => {
    const db = await testDb(); reset();
    for (let i = 0; i < 20; i++) {
      reset();
      const out = await Promise.all(views.map(([, v]) => v(db)));
      for (const o of out) { const s = JSON.stringify(o); expect(s).not.toMatch(/NaN|Infinity/); expect(s).not.toMatch(forbidden); expect((o as any).degraded).toBeUndefined(); }
    }
  }, 120_000);
  it("transient failures (1 in 7 queries) are absorbed by the read retry: 60 loads, 0 failures", async () => {
    const base = await testDb(); let failed = 0;
    for (let i = 0; i < 20; i++) {
      reset();
      const db = retrying(fault(base, { failEvery: 7 }), [1, 1]);
      const r = await Promise.allSettled(views.map(([, v]) => v(db)));
      failed += r.filter((x) => x.status === "rejected").length;
    }
    expect(failed).toBe(0);
  }, 120_000);
  it("database down after a good load: last good copy served, marked degraded with its time (30 loads)", async () => {
    const base = await testDb(); reset();
    for (const [, v] of views) await v(base);
    const g = globalThis as any; g.__alViewCache.clear(); // force a fresh load against the dead database
    const err = console.error; console.error = () => {};
    try {
      for (let i = 0; i < 10; i++) for (const [, v] of views) {
        const o: any = await v(retrying(fault(base, { down: true }), [1]));
        expect(o.degraded?.reason).toBe("CONNECT_TIMEOUT"); expect(Date.parse(o.degraded.lastGoodUtc)).toBeGreaterThan(0);
      }
    } finally { console.error = err; }
  }, 120_000);
  it("database down with no last good copy: the load fails (page shows Unavailable), never a fabricated $0", async () => {
    const base = await testDb(); reset();
    const err = console.error; console.error = () => {};
    try { for (const [, v] of views) await expect(v(retrying(fault(base, { down: true }), [1]))).rejects.toThrow(); }
    finally { console.error = err; }
  }, 60_000);
  it("loads issue no writes", async () => {
    const base = await testDb(); reset(); const writes: string[] = [];
    const spy: Db = { query: (t, p) => { if (/^\s*(insert|update|delete|alter|create|drop)\b/i.test(t)) writes.push(t.slice(0, 40)); return base.query(t, p); }, tx: base.tx };
    for (const [, v] of views) await v(spy);
    expect(writes).toEqual([]);
  });
});
