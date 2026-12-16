import { describe, it, expect } from "vitest";
import { sizeBuy } from "../../src/risk/size.ts";
import { exitReason } from "../../src/broker/exits.ts";
import { liquidationStart } from "../../src/jobs/calendar.ts";
import { score } from "../../src/strategy/score.ts";
import { D } from "../../src/money.ts";

// 10,000 seeded randomized scenarios per property. Seed fixed so a failure reproduces; the failing case is printed.
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
const N = 10_000;
const money = (r: () => number, max: number) => D(Math.floor(r() * max * 100)).div(100);

describe("risk properties (10,000 scenarios each)", () => {
  it("sizing: no breach of the 10% / active cap, cash reserve, or whole-share rule; every veto is explained", () => {
    const r = rng(20261216); const breaches: any[] = []; let filled = 0;
    for (let n = 0; n < N; n++) {
      const E = money(r, 300_000).add(r() < 0.02 ? -50_000 : 0);
      const inp = { equity: E, cash: money(r, 120_000).sub(r() < 0.02 ? 200 : 0), reservations: money(r, 30_000), feeCushion: 1, policyMinCash: money(r, 10_000),
        activeCapBps: Math.floor(r() * 2000), heldQty: Math.floor(r() * 300), conservativeMark: money(r, 500), outstandingBuyValue: money(r, 5_000), buyLimit: money(r, 800).add("0.01") };
      const s = sizeBuy(inp);
      if (s.veto) { if (!s.operands.version) breaches.push({ n, why: "veto without operands" }); continue; }
      filled++;
      const k = Math.min(0.1, inp.activeCapBps / 10000);
      const cost = D(inp.buyLimit).mul(s.qty), V = D(inp.heldQty).mul(inp.conservativeMark).add(inp.outstandingBuyValue);
      const B = Math.max(E.mul(0.05).toNumber(), Number(inp.policyMinCash), 1);
      if (!Number.isInteger(s.qty) || s.qty < 1) breaches.push({ n, why: "fractional or zero qty", inp });
      if (V.add(cost).gt(E.mul(k))) breaches.push({ n, why: "over cap", inp });
      if (V.add(cost).gt(E.mul(0.1))) breaches.push({ n, why: "over 10%", inp });
      if (D(inp.cash).sub(inp.reservations).sub(1).sub(cost).lt(B)) breaches.push({ n, why: "reserve breach", inp });
    }
    expect(breaches.slice(0, 3)).toEqual([]);
    expect(filled).toBeGreaterThan(500); // the generator actually exercises the accept path
  });

  it("concurrent buys sharing cash: reservations accumulate, cash never goes below the reserve", () => {
    const r = rng(7); const bad: any[] = [];
    for (let n = 0; n < N; n++) {
      const E = money(r, 200_000).add(1000), cash = money(r, 60_000); let R = D(0);
      for (let b = 0; b < 1 + Math.floor(r() * 6); b++) {
        const s = sizeBuy({ equity: E, cash, reservations: R, feeCushion: 1, policyMinCash: 0, activeCapBps: 1000, heldQty: 0, conservativeMark: 0, outstandingBuyValue: 0, buyLimit: money(r, 400).add("1") });
        if (!s.veto) R = R.add(s.operands.cost);
      }
      if (cash.sub(R).sub(1).lt(Math.max(E.mul(0.05).toNumber(), 1)) && R.gt(0)) bad.push({ n, cash: cash.toString(), R: R.toString() });
    }
    expect(bad.slice(0, 3)).toEqual([]);
  });

  it("exits: a held position at or past its liquidation time, over cap, or past the window always has an exit reason", () => {
    const r = rng(42); const bad: any[] = [];
    const sess = (d: string, closeH = 21) => ({ session_date: d, open_utc: new Date(`${d}T14:30:00Z`), close_utc: new Date(`${d}T${closeH}:00:00Z`), early_close: closeH !== 21 });
    for (let n = 0; n < N; n++) {
      const deadline = sess("2026-12-18", r() < 0.2 ? 18 : 21);
      const now = new Date(liquidationStart(deadline).getTime() + Math.floor((r() - 0.5) * 6 * 3600_000));
      const equity = money(r, 200_000).add(1000), capBps = Math.floor(r() * 1000) + 1, vwap = money(r, 300).add(1);
      const positionValue = money(r, 30_000), mark = r() < 0.1 ? null : money(r, 400);
      const pastWindow = r() < 0.05;
      const why = exitReason({ now, session: sess(r() < 0.1 ? "2026-12-21" : "2026-12-18"), deadline, pastWindow, vwap, mark, positionValue, equity, capBps });
      const due = pastWindow || now >= liquidationStart(deadline) || positionValue.gt(equity.mul(Math.min(0.1, capBps / 10000)));
      if (due && !why) bad.push({ n, now: now.toISOString(), pastWindow });
    }
    expect(bad.slice(0, 3)).toEqual([]);
  });

  it("score: nothing non-material or under 75 after weighting ever enters", () => {
    const r = rng(99); let bad = 0;
    for (let n = 0; n < N; n++) {
      const i = { materialEvent: r() < 0.6, primary: r() < 0.3, accountableReporting: r() < 0.6, ageHours: r() * 30, corroborated: r() < 0.3, sourceWeight: D(0.65 + r() * 0.5) };
      const s = score(i);
      if (s.verdict === "enter" && (!i.materialEvent || s.adjusted.lt(75))) bad++;
    }
    expect(bad).toBe(0);
  });
});
