import "server-only";
import type { Db } from "../db/index.ts";
import * as P from "../accounting/portfolio.ts";

// Replay data lives in its own database and its own env tag; it is labelled on every page.
export const ENV = process.env.DATA_ENV === "replay" ? "replay" : "pilot";
const PILOT_START = process.env.PILOT_START_ET ?? "2026-12-14", PILOT_END = process.env.PILOT_END_ET ?? "2026-12-18";

export async function deskView(db: Db) {
  const c = await P.core(db, ENV);
  const [series, ledger, counts, skipped, sources, policies, costs, reports, health] = await Promise.all([
    P.equitySeries(db, ENV), P.ledger(db, ENV), P.closeCounts(db, ENV, PILOT_START, PILOT_END), P.skipped(db, ENV), P.sourceHistory(db, ENV), P.policyChanges(db, ENV), P.costs(db, ENV), P.reports(db, ENV), P.health(db, ENV)]);
  return { ...c.env, data: { core: c, series, ledger, counts, skipped, sources, policies, costs, reports, health } };
}
export async function ownerView(db: Db) {
  const c = await P.core(db, ENV);
  const [series, ledger] = await Promise.all([P.equitySeries(db, ENV), P.ledger(db, ENV)]);
  const contributors = ledger.filter((r: any) => r.realized_pnl !== null).map((r: any) => ({ symbol: r.symbol, pnl: r.realized_pnl })).concat(c.exposure.map((e) => ({ symbol: e.symbol, pnl: e.unrealized })))
    .filter((x) => x.pnl !== null).sort((a, b) => Math.abs(Number(b.pnl)) - Math.abs(Number(a.pnl)));
  return { ...c.env, data: { core: c, series, mainContributor: contributors[0] ?? null } };
}
export async function familyView(db: Db) {
  const c = await P.core(db, ENV);
  return { ...c.env, data: { core: { equity: c.equity, cash: c.cash, start: c.start, returnPct: c.returnPct, exposure: c.exposure.map((e) => ({ symbol: e.symbol, weight: e.weight })) }, share: P.familyShare(c, process.env.FAMILY_WEIGHT || undefined) } };
}
export async function healthView(db: Db) {
  const [h, c] = await Promise.all([P.health(db, ENV), P.core(db, ENV)]);
  return { ...c.env, beats: h.beats, frozen: h.frozen.map((i: any) => ({ key: i.key, effect: i.effect, recovery: i.recovery })), openIncidents: h.incidents.length, pendingExits: h.exits.length };
}
