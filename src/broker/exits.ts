import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import type { Alpaca } from "./paper.ts";
import { submit } from "./dispatch.ts";
import { D, Decimal } from "../money.ts";
import { openIncident, audit } from "../incidents.ts";
import { type Session, liquidationStart, MIN } from "../jobs/calendar.ts";

export const STOP_PCT = D("0.02"), TAKE_PCT = D("0.04");

export interface ExitInput { now: Date; session: Session | null; deadline: Session | null; pastWindow: boolean; vwap: Decimal; mark: Decimal | null; positionValue: Decimal; equity: Decimal; capBps: number; }

/** Pure exit rule, first reason wins: mandatory deadline, risk reduction, stop, take-profit. */
export function exitReason(i: ExitInput): "deadline" | "remediation" | "over_cap" | "stop" | "take_profit" | null {
  if (i.pastWindow) return "remediation";
  if (i.deadline && i.now >= liquidationStart(i.deadline)) return "deadline";
  if (i.deadline && i.session && i.deadline.session_date < i.session.session_date) return "deadline"; // missed deadline: exit at once
  const k = Decimal.min(D("0.10"), D(i.capBps).div(10000));
  if (i.positionValue.gt(k.mul(i.equity))) return "over_cap";
  if (i.mark) {
    if (i.mark.lte(i.vwap.mul(D(1).sub(STOP_PCT)))) return "stop";
    if (i.mark.gte(i.vwap.mul(D(1).add(TAKE_PCT)))) return "take_profit";
  }
  return null;
}

export interface ExitCtx { db: Db; env: string; broker: Alpaca; now: Date; session: Session | null; sessions: Session[]; pilotEnd: string; equity: Decimal; capBps: number; positions: any[]; }

/** Runs every minute, independent of AI, mail and news. Sells confirmed held quantity minus pending sells; never oversells. */
export async function runExits(c: ExitCtx) {
  const { db, env, broker } = c;
  if (!c.session) return { submitted: 0, note: "market closed" };
  let submitted = 0;
  // ::text so the date compares as an ET session key, not a JS Date (a silent mismatch would skip forced exits).
  const cycles = await db.query<any>("select *, deadline_session::text as deadline_session from cycles where env=$1 and status in ('open','reducing')", [env]);
  for (const cy of cycles) {
    const pos = c.positions.find((p) => p.symbol === cy.symbol);
    const held = D(pos?.qty ?? 0);
    if (held.lte(0)) continue;
    const pending = await one<any>(db, `select coalesce(sum(qty - filled_qty),0) q from orders where env=$1 and symbol=$2 and side='sell' and status in ('reserved','submitting','accepted','partial','unknown')`, [env, cy.symbol]);
    const sellable = held.sub(pending.q).floor();
    const deadline = c.sessions.find((s) => s.session_date === cy.deadline_session) ?? null;
    const vwap = D(cy.entry_cost).div(D(cy.entry_qty).gt(0) ? cy.entry_qty : 1);
    const mark = pos?.current_price ? D(pos.current_price) : null;
    // Exposure is measured net of sells already pending, so a pending trim is never trimmed again.
    const pxNow = mark ?? D(pos.current_price ?? 0);
    const netValue = sellable.gt(0) ? sellable.mul(pxNow) : D(0);
    const reason = exitReason({ now: c.now, session: c.session, deadline, pastWindow: c.session.session_date > c.pilotEnd, vwap, mark, positionValue: netValue, equity: c.equity, capBps: c.capBps });
    if (deadline && c.session.session_date === deadline.session_date) {
      const left = (deadline.close_utc.getTime() - c.now.getTime()) / MIN;
      for (const m of [5, 15, 30]) if (left <= m && held.gt(0)) { await openIncident(db, env, { key: `exit_unfilled:${cy.id}:${m}`, severity: m <= 15 ? "critical" : "warn", dependency: "alpaca", message: `${cy.symbol} still held with ${Math.round(left)} min to close`, effect: m <= 5 ? "Breach likely; entries frozen" : "Escalated", freezes: m <= 5 }); break; }
    }
    if (!reason || sellable.lte(0)) continue;
    // Cancel this symbol's open buys first so a late buy fill can't reopen exposure.
    const buys = await db.query<any>("select * from orders where env=$1 and symbol=$2 and side='buy' and status in ('accepted','partial') and broker_order_id is not null", [env, cy.symbol]);
    for (const b of buys) await broker.cancelOrder(b.broker_order_id);
    if (buys.length) continue; // re-read residuals next pass before selling
    let qty = sellable;
    if (reason === "over_cap") {
      const target = Decimal.min(D("0.08"), Decimal.min(D("0.10"), D(c.capBps).div(10000)).mul("0.9")).mul(c.equity);
      qty = Decimal.min(sellable, netValue.sub(target).div(pxNow).ceil());
      if (qty.lte(0)) continue;
    }
    const n = (await one<any>(db, "select count(*)::int n from orders where env=$1 and cycle_id=$2 and side='sell'", [env, cy.id])).n + 1;
    const order = await one<any>(db, `insert into orders(env, client_order_id, cycle_id, symbol, side, type, qty, status, reason, corr) values ($1,$2,$3,$4,'sell','market',$5,'reserved',$6,$7) on conflict (env, client_order_id) do nothing returning id`,
      [env, `al-s-${env.slice(0, 1)}${cy.id}-${n}`, cy.id, cy.symbol, qty.toString(), reason, cy.corr]);
    if (!order) continue;
    if (["deadline", "remediation"].includes(reason)) await db.query("update cycles set forced_exit=true, exit_reason=coalesce(exit_reason,$2) where id=$1", [cy.id, reason]);
    else await db.query("update cycles set exit_reason=coalesce(exit_reason,$2) where id=$1", [cy.id, reason]);
    if (reason === "remediation") await openIncident(db, env, { key: `post_window_exposure:${cy.symbol}`, severity: "critical", message: `${cy.symbol} still held after the pilot window`, effect: "Remediation sell submitted; logged as breach", freezes: true });
    await audit(db, env, "exits", "exit_order", "cycles", cy.id, { reason, qty: qty.toString(), mark: mark?.toString(), vwap: vwap.toString() });
    await submit(db, env, broker, order.id);
    submitted++;
  }
  return { submitted };
}
