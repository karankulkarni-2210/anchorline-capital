import { describe, it, expect } from "vitest";
import { secGet } from "../../src/feeds/sec.ts";

const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
describe("SEC EDGAR transient failures", () => {
  it("one timeout is retried and recovers; no error reaches the incident path", async () => {
    let n = 0;
    const r = await secGet("https://www.sec.gov/x", "ua", (async () => { if (n++ === 0) throw timeout(); return new Response("ok"); }) as typeof fetch);
    expect(await r.text()).toBe("ok"); expect(n).toBe(2);
  }, 10_000);
  it("a sustained outage still fails after one retry, with a readable message", async () => {
    let n = 0;
    await expect(secGet("https://www.sec.gov/y", "ua", (async () => { n++; throw timeout(); }) as typeof fetch)).rejects.toThrow("retried once");
    expect(n).toBe(2);
  }, 10_000);
  it("a 404 is not retried", async () => {
    let n = 0;
    await expect(secGet("https://www.sec.gov/z", "ua", (async () => { n++; return new Response("", { status: 404 }); }) as typeof fetch)).rejects.toThrow("SEC 404");
    expect(n).toBe(1);
  });
});
