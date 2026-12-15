import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import type { Alpaca } from "./paper.ts";
import { D } from "../money.ts";
import { openIncident, resolveIncident, beat, audit } from "../incidents.ts";
import { etDateOf, deadlineSession, loadSessions } from "../jobs/calendar.ts";
import { sourceWeight, outcomeOf, WEIGHT_FORMULA } from "../learning/update.ts";

export function mapStatus(s: string): string {
  if (s === "partially_filled") return "partial";
  if (s === "filled") return "filled";
  if (s === "canceled") return "canceled";
  if (s === "expired") return "expired";
  if (["rejected", "stopped", "suspended"].includes(s)) return "rejected";
  return "accepted";
}
export const TERMINAL = ["filled", "canceled", "expired", "rejected"];

export interface ReconcileCtx { db: Db; env: string; broker: Alpaca; expectedAccountId: string; pilotStart: string; pilotEnd: string; maxHoldingSessions: () => Promise<number>; now?: () => Date; }

/** Pull broker truth (account, orders, fills, positions), fold it into our state machines and snapshot it. */
export async function reconcile(c: ReconcileCtx) {
  const { db, env, broker } = c;
  const now = c.now?.() ?? new Date();
  const account = await broker.account();
  // Accept the internal UUID or the "PA..." account number the Alpaca dashboard shows.
  if (account.id !== c.expectedAccountId && account.account_number !== c.expectedAccountId) {
    await openIncident(db, env, { key: "account_mismatch", severity: "critical", dependency: "alpaca", message: "Broker account does not match the configured paper account", effect: "All new entries frozen", freezes: true, recovery: "Correct EXPECTED_PAPER_ACCOUNT_ID or keys, then resolve manually" });
    throw new Error("account mismatch");
  }
  if (account.trading_blocked || account.account_blocked) await openIncident(db, env, { key: "account_blocked", severity: "critical", dependency: "alpaca", message: "Broker reports trading blocked", effect: "New entries frozen; exits attempted", freezes: true });
  else await resolveIncident(db, env, "account_blocked");

  const after = new Date(c.pilotStart + "T00:00:00Z"); after.setUTCDate(after.getUTCDate() - 1);
  const brokerOrders = await broker.orders({ status: "all", after: after.toISOString(), limit: "500", direction: "asc" });
  for (const o of brokerOrders) {
    const status = mapStatus(o.status);
    const existing = await one<any>(db, "select id, status from orders where env=$1 and client_order_id=$2", [env, o.client_order_id]);
    if (existing) {
      await db.query(`update orders set broker_order_id=$3, status=$4, filled_qty=$5, filled_avg_price=$6, raw=$7, updated_at=now() where env=$1 and id=$2`,
        [env, existing.id, o.id, status, o.filled_qty ?? "0", o.filled_avg_price, JSON.stringify(o)]);
      if (existing.status !== status) await audit(db, env, "reconcile", "order_status", "orders", existing.id, { from: existing.status, to: status, broker: o.id });
    } else {
      // An order we never created: visible, frozen, never silently adopted.
      await db.query(`insert into orders(env, client_order_id, broker_order_id, symbol, side, type, qty, limit_price, status, reason, filled_qty, filled_avg_price, ours, submitted_at, raw, corr)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'external',$10,$11,false,$12,$13,'reconcile') on conflict do nothing`,
        [env, o.client_order_id, o.id, o.symbol, o.side, o.type, o.qty ?? "0", o.limit_price, status, o.filled_qty ?? "0", o.filled_avg_price, o.submitted_at, JSON.stringify(o)]);
      await openIncident(db, env, { key: `external_order:${o.id}`, severity: "critical", dependency: "alpaca", message: `Order ${o.symbol} ${o.side} ${o.qty} not created by Anchorline`, effect: "New entries frozen until reviewed; exits continue", freezes: true, recovery: "Confirm origin, then resolve the incident" });
    }
  }
  // Reservations of finished buys are released or consumed.
  await db.query(`update reservations r set status = case when o.status='filled' or o.filled_qty>0 then 'consumed' else 'released' end
    from orders o where o.reservation_id=r.id and r.env=$1 and r.status='held' and o.status = any($2)`, [env, TERMINAL]);

  // Fills, deduplicated by broker execution id.
  let token: string | undefined; let pages = 0;
  const lastFill = await one<any>(db, "select execution_id from fills where env=$1 order by filled_at desc, id desc limit 1", [env]);
  token = lastFill?.execution_id;
  while (pages++ < 10) {
    const acts = await broker.fills(after.toISOString(), token);
    if (!acts?.length) break;
    for (const a of acts) {
      const cyc = await one<any>(db, `select c.id from cycles c join orders o on o.cycle_id=c.id where o.env=$1 and o.broker_order_id=$2`, [env, a.order_id]);
      await db.query(`insert into fills(env, execution_id, broker_order_id, symbol, side, qty, price, filled_at, cycle_id, orphan, raw) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (env, execution_id) do nothing`,
        [env, a.id, a.order_id, a.symbol, a.side, a.qty, a.price, a.transaction_time, cyc?.id ?? null, !cyc, JSON.stringify(a)]);
      if (!cyc) await openIncident(db, env, { key: `orphan_fill:${a.id}`, severity: "critical", dependency: "alpaca", message: `Fill ${a.symbol} ${a.side} ${a.qty} @ ${a.price} has no matching Anchorline order`, effect: "New entries frozen; position still managed for exit", freezes: true });
    }
    token = acts[acts.length - 1].id;
    if (acts.length < 100) break;
  }

  // Fold fills into cycles (derived from the fills table, so a duplicate update can't double count).
  const positions = await broker.positions();
  const posBySym = new Map<string, any>(positions.map((p: any) => [p.symbol, p]));
  const sessions = await loadSessions(db);
  const maxHold = await c.maxHoldingSessions();
  const live = await db.query<any>("select * from cycles where env=$1 and status in ('pending','open','reducing')", [env]);
  for (const cy of live) {
    const agg = await one<any>(db, `select coalesce(sum(qty) filter (where side='buy'),0) bq, coalesce(sum(qty*price) filter (where side='buy'),0) bc,
      coalesce(sum(qty) filter (where side='sell'),0) sq, coalesce(sum(qty*price) filter (where side='sell'),0) sp, min(filled_at) filter (where side='buy') first_buy
      from fills where env=$1 and cycle_id=$2`, [env, cy.id]);
    const openOrders = await one<any>(db, `select count(*) filter (where side='buy') b, count(*) filter (where side='sell') s from orders where env=$1 and cycle_id=$2 and status in ('reserved','submitting','accepted','partial','unknown')`, [env, cy.id]);
    const bq = D(agg.bq), sq = D(agg.sq), brokerQty = D(posBySym.get(cy.symbol)?.qty ?? 0);
    let status = cy.status;
    if (bq.isZero() && Number(openOrders.b) === 0 && cy.status === "pending") status = "abandoned";
    else if (bq.gt(0)) status = Number(openOrders.s) > 0 || sq.gt(0) ? "reducing" : "open";
    const firstSession = agg.first_buy ? etDateOf(new Date(agg.first_buy)) : null;
    // Shortened rules apply to open positions too: deadline recomputed from the current policy every pass.
    const deadline = firstSession ? deadlineSession(sessions, firstSession, maxHold, c.pilotEnd) : null;
    if (bq.gt(0) && brokerQty.isZero() && sq.gte(bq) && Number(openOrders.b) === 0 && Number(openOrders.s) === 0) status = "closed";
    await db.query(`update cycles set status=$3, entry_qty=$4, entry_cost=$5, exit_qty=$6, exit_proceeds=$7, opened_at=coalesce(opened_at,$8), first_fill_session=$9, deadline_session=$10,
      closed_at = case when $3='closed' then coalesce(closed_at, now()) end, realized_pnl = case when $3='closed' then $7::numeric - $5::numeric - fees end where env=$1 and id=$2`,
      [env, cy.id, status, agg.bq, agg.bc, agg.sq, agg.sp, agg.first_buy, firstSession, deadline]);
    if (status === "closed") await learnFromClose(db, env, cy.id);
  }

  // Broker positions with no live cycle are orphans.
  for (const p of positions) {
    const has = await one<any>(db, "select id from cycles where env=$1 and symbol=$2 and status in ('pending','open','reducing')", [env, p.symbol]);
    if (!has) await openIncident(db, env, { key: `orphan_position:${p.symbol}`, severity: "critical", dependency: "alpaca", message: `Broker holds ${p.qty} ${p.symbol} with no Anchorline cycle`, effect: "New entries frozen; position flagged for exit", freezes: true });
  }

  const openOrders = brokerOrders.filter((o: any) => !TERMINAL.includes(mapStatus(o.status)));
  await db.query(`insert into snapshots(env, session_date, equity, cash, last_equity, positions, open_orders, account, status) values ($1,$2,$3,$4,$5,$6,$7,$8,'ok')`,
    [env, etDateOf(now), account.equity, account.cash, account.last_equity, JSON.stringify(positions), JSON.stringify(openOrders), JSON.stringify(sanitizeAccount(account))]);
  await beat(db, "broker_sync", true, { orders: brokerOrders.length, positions: positions.length });
  await resolveIncident(db, env, "broker_unreachable");
  return { account, positions, openOrders };
}

export function sanitizeAccount(a: any) {
  const { id, account_number, ...rest } = a;
  return { ...rest, account_ref: String(account_number ?? id ?? "").slice(-4) };
}

/** Idempotent: unique (env, cycle_id) in source_updates means a duplicate close changes the weight once only. */
export async function learnFromClose(db: Db, env: string, cycleId: number) {
  await db.tx(async (t) => {
    const cy = await one<any>(t, "select * from cycles where env=$1 and id=$2", [env, cycleId]);
    if (!cy || cy.status !== "closed" || !cy.source_id || cy.realized_pnl === null) return;
    const exists = await one(t, "select 1 from source_updates where env=$1 and cycle_id=$2", [env, cycleId]);
    if (exists) return;
    const src = await one<any>(t, "select * from sources where id=$1 for update", [cy.source_id]);
    const outcome = outcomeOf(cy.realized_pnl);
    const W = src.wins + (outcome === "win" ? 1 : 0), L = src.losses + (outcome === "loss" ? 1 : 0);
    const w = sourceWeight(W, L);
    await t.query(`insert into source_updates(env, source_id, cycle_id, outcome, prior_weight, new_weight, wins, losses, sample_size, formula_version, confounded) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [env, cy.source_id, cycleId, outcome, src.weight, w.toFixed(6), W, L, W + L + src.ties + (outcome === "tie" ? 1 : 0), WEIGHT_FORMULA, cy.forced_exit]);
    await t.query("update sources set wins=$2, losses=$3, ties=ties+$4, weight=$5, version=version+1, updated_at=now() where id=$1", [cy.source_id, W, L, outcome === "tie" ? 1 : 0, w.toFixed(6)]);
    await t.query("update cycles set learned_at=now() where id=$1", [cycleId]);
  });
}
