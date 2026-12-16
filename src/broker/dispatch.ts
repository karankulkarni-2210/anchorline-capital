import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import { BrokerError, type Alpaca } from "./paper.ts";
import { mapStatus } from "./reconcile.ts";
import { audit, openIncident } from "../incidents.ts";
import { D } from "../money.ts";

/**
 * Submit an order that is already persisted as 'reserved'. Uncertain outcomes become 'unknown'
 * and are resolved by client_order_id lookup; a POST is never blindly repeated.
 */
export async function submit(db: Db, env: string, broker: Alpaca, orderId: number) {
  const o = await one<any>(db, "update orders set status='submitting', submitted_at=now(), updated_at=now() where env=$1 and id=$2 and status='reserved' returning *", [env, orderId]);
  if (!o) return null; // someone else already took it
  const body: Record<string, unknown> = { symbol: o.symbol, qty: D(o.qty).toString(), side: o.side, type: o.type, time_in_force: "day", client_order_id: o.client_order_id, extended_hours: false };
  if (o.type === "limit") body.limit_price = D(o.limit_price).toFixed(D(o.limit_price).gte(1) ? 2 : 4);
  try {
    const r = await broker.submitOrder(body);
    await db.query("update orders set broker_order_id=$3, status=$4, raw=$5, updated_at=now() where env=$1 and id=$2", [env, orderId, r.id, mapStatus(r.status), JSON.stringify(r)]);
    await audit(db, env, "dispatch", "order_submitted", "orders", orderId, { client_order_id: o.client_order_id, broker: r.id, status: r.status });
    return r;
  } catch (e) {
    const err = e as BrokerError;
    if (err.uncertain) {
      await db.query("update orders set status='unknown', updated_at=now() where env=$1 and id=$2", [env, orderId]);
      await audit(db, env, "dispatch", "order_unknown", "orders", orderId, { error: String(err.message).slice(0, 300) });
    } else {
      await db.query("update orders set status='rejected', raw=$3, updated_at=now() where env=$1 and id=$2", [env, orderId, JSON.stringify({ error: String(err.message).slice(0, 500) })]);
      await db.query("update reservations set status='released' where id=$1 and status='held'", [o.reservation_id]);
      await audit(db, env, "dispatch", "order_rejected", "orders", orderId, { error: String(err.message).slice(0, 300) });
      if (o.side === "sell") await openIncident(db, env, { key: `sell_rejected:${o.client_order_id}`, severity: "critical", dependency: "alpaca", message: `Sell ${o.symbol} rejected: ${String(err.message).slice(0, 200)}`, effect: "Exit retried next pass with a new order id", freezes: true });
    }
    return null;
  }
}

/** Resolve orders whose acceptance is unknown by looking them up by client_order_id. */
export async function resolveUnknown(db: Db, env: string, broker: Alpaca) {
  const rows = await db.query<any>("select * from orders where env=$1 and status in ('unknown','submitting') and updated_at < now() - interval '5 seconds'", [env]);
  for (const o of rows) {
    const r = await broker.orderByClientId(o.client_order_id);
    if (r) {
      await db.query("update orders set broker_order_id=$3, status=$4, raw=$5, updated_at=now() where env=$1 and id=$2", [env, o.id, r.id, mapStatus(r.status), JSON.stringify(r)]);
      await audit(db, env, "dispatch", "unknown_resolved", "orders", o.id, { broker: r.id, status: r.status });
    } else if (Date.now() - new Date(o.submitted_at ?? o.updated_at).getTime() > 120_000) {
      await db.query("update orders set status='rejected', updated_at=now() where env=$1 and id=$2", [env, o.id]);
      await db.query("update reservations set status='released' where id=$1 and status='held'", [o.reservation_id]);
      await audit(db, env, "dispatch", "unknown_not_found", "orders", o.id, { note: "not at broker after 120s; treated as not accepted" });
    }
  }
}

/** Orders left 'reserved' by a crash or watchdog restart between commit and POST. A stranded sell is submitted (exits must
 *  still go out); a stranded buy is expired and its cash released, since its limit was priced on a quote that is now old. */
export async function recoverReserved(db: Db, env: string, broker: Alpaca, olderThanS = 60) {
  const rows = await db.query<any>("select id, side, reservation_id from orders where env=$1 and status='reserved' and created_at < now() - make_interval(secs => $2)", [env, olderThanS]);
  let sells = 0, buys = 0;
  for (const o of rows) {
    if (o.side === "sell") { await submit(db, env, broker, o.id); sells++; continue; }
    const x = await one(db, "update orders set status='expired', updated_at=now() where env=$1 and id=$2 and status='reserved' returning id", [env, o.id]);
    if (!x) continue;
    await db.query("update reservations set status='released' where id=$1 and status='held'", [o.reservation_id]);
    await audit(db, env, "dispatch", "stranded_buy_expired", "orders", o.id, { note: "reserved but never submitted (process restart); not sent on a stale quote" });
    buys++;
  }
  return { sells, buys };
}
