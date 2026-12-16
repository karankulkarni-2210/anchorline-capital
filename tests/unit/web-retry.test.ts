import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { retrying, transient } = await import("../../src/web/db.ts");

describe("read retries", () => {
  const err = (code: string) => Object.assign(new Error(`write ${code}`), { code });
  it("retries a connection timeout and succeeds; never retries a query error", async () => {
    let n = 0;
    const db = retrying({ query: async () => { if (++n < 3) throw err("CONNECT_TIMEOUT"); return [{ ok: 1 }] as any; }, tx: async () => null as any }, [1, 1]);
    expect(await db.query("select 1")).toEqual([{ ok: 1 }]); expect(n).toBe(3);
    let m = 0;
    const bad = retrying({ query: async () => { m++; throw Object.assign(new Error("syntax error"), { code: "42601" }); }, tx: async () => null as any }, [1, 1]);
    await expect(bad.query("select")).rejects.toThrow("syntax"); expect(m).toBe(1);
  });
  it("gives up after three attempts", async () => {
    let n = 0;
    const db = retrying({ query: async () => { n++; throw err("CONNECT_TIMEOUT"); }, tx: async () => null as any }, [1, 1]);
    await expect(db.query("x")).rejects.toThrow(); expect(n).toBe(3);
  });
  it("classifies pooler failures as transient", () => {
    for (const c of ["CONNECT_TIMEOUT", "CONNECTION_ENDED", "ECONNRESET", "53300"]) expect(transient(err(c))).toBe(true);
    expect(transient(new Error("too many connections for role anchorline_web"))).toBe(true);
    expect(transient(Object.assign(new Error("permission denied"), { code: "42501" }))).toBe(false);
  });
});
