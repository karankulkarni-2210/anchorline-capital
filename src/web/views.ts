import "server-only";
import type { Db } from "../db/index.ts";
import * as P from "../accounting/portfolio.ts";

// Replay data lives in its own database and its own env tag; it is labelled on every page.
export const ENV = process.env.DATA_ENV === "replay" ? "replay" : "pilot";
export const PILOT_START = process.env.PILOT_START_ET ?? "2026-12-16", PILOT_END = process.env.PILOT_END_ET ?? "2026-12-20";

import { cached } from "./cache.ts";

export function deskView(db: Db) { return cached("desk", () => loadDesk(db)); }
async function loadDesk(db: Db) {
  const c = await P.core(db, ENV);
  const [series, marks, ledger, counts, skipped, ai, pipe, sources, policies, costs, reports, health] = await Promise.all([
    P.equitySeries(db, ENV), P.chartMarks(db, ENV), P.ledger(db, ENV), P.closeCounts(db, ENV, PILOT_START, PILOT_END), P.skipped(db, ENV), P.aiDecisions(db, ENV), P.pipelineHealth(db, ENV), P.sourceHistory(db, ENV), P.policyChanges(db, ENV), P.costs(db, ENV), P.reports(db, ENV), P.health(db, ENV)]);
  return { ...c.env, data: { core: c, series, marks, ledger, counts, skipped, ai, pipe, sources, policies, costs, reports, health } };
}
export function ownerView(db: Db) { return cached("owner", () => loadOwner(db)); }
async function loadOwner(db: Db) {
  const c = await P.core(db, ENV);
  const [series, marks, ledger] = await Promise.all([P.equitySeries(db, ENV), P.chartMarks(db, ENV), P.ledger(db, ENV)]);
  const contributors = ledger.filter((r: any) => r.realized_pnl !== null).map((r: any) => ({ symbol: r.symbol, pnl: r.realized_pnl })).concat(c.exposure.map((e) => ({ symbol: e.symbol, pnl: e.unrealized })))
    .filter((x) => x.pnl !== null).sort((a, b) => Math.abs(Number(b.pnl)) - Math.abs(Number(a.pnl)));
  return { ...c.env, data: { core: c, series, marks, mainContributor: contributors[0] ?? null } };
}
export function familyView(db: Db) { return cached("family", () => loadFamily(db)); }
async function loadFamily(db: Db) {
  const c = await P.core(db, ENV);
  return { ...c.env, data: { core: { equity: c.equity, cash: c.cash, start: c.start, returnPct: c.returnPct, exposure: c.exposure.map((e) => ({ symbol: e.symbol, weight: e.weight })), invested: c.invested, realized: c.realized, unrealized: c.unrealized, closedCount: c.closedCount, capBps: c.policy.maxWeightBps, maxHoldingSessions: c.policy.maxHoldingSessions, largestWeight: c.largest?.weight ?? null }, share: P.familyShare(c, process.env.FAMILY_WEIGHT || undefined) } };
}
export async function healthView(db: Db) {
  const [h, c] = await Promise.all([P.health(db, ENV), P.core(db, ENV)]);
  return { ...c.env, beats: h.beats, frozen: h.frozen.map((i: any) => ({ key: i.key, effect: i.effect, recovery: i.recovery })), openIncidents: h.incidents.length, pendingExits: h.exits.length };
}
