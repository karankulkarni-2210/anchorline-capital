import { D, Decimal } from "../money.ts";

export interface SizeInput {
  equity: Decimal.Value;          // E broker equity
  cash: Decimal.Value;            // C actual cash (no buying power, no unsettled proceeds)
  reservations: Decimal.Value;    // R all unfilled buy reservations
  feeCushion: Decimal.Value;      // F
  policyMinCash: Decimal.Value;
  activeCapBps: number;           // policy max weight in basis points
  heldQty: Decimal.Value;
  conservativeMark: Decimal.Value;
  outstandingBuyValue: Decimal.Value; // outstanding buys for this symbol at worst limit
  buyLimit: Decimal.Value;
}

export interface SizeResult {
  qty: number;
  veto: string | null;
  operands: Record<string, string>;
}

export const FORMULA_VERSION = "size-v1";

/** spec/execution.md capital formula. Pure; every operand is returned for persistence. */
export function sizeBuy(i: SizeInput): SizeResult {
  const E = D(i.equity), C = D(i.cash), R = D(i.reservations), F = D(i.feeCushion), L = D(i.buyLimit);
  const k = Decimal.min(D("0.10"), D(i.activeCapBps).div(10000));
  const target = Decimal.min(D("0.08"), k.mul("0.9"));
  const B = Decimal.max(E.mul("0.05"), D(i.policyMinCash), D(1));
  const V = D(i.heldQty).mul(i.conservativeMark).add(i.outstandingBuyValue);
  const room = target.mul(E).sub(V);
  const free = C.sub(R).sub(B).sub(F);
  const H = Decimal.max(D(0), Decimal.min(room, free));
  const operands: Record<string, string> = { version: FORMULA_VERSION, E: E.toString(), C: C.toString(), R: R.toString(), F: F.toString(), B: B.toString(), k: k.toString(), target: target.toString(), V: V.toString(), H: H.toString(), buyLimit: L.toString() };
  const veto = (reason: string): SizeResult => ({ qty: 0, veto: reason, operands });
  if (!E.isFinite() || E.lte(0)) return veto("nonpositive_equity");
  if (L.lte(0)) return veto("bad_limit");
  if (C.isNeg()) return veto("negative_cash");
  const qty = H.div(L).floor().toNumber();
  operands.qty = String(qty);
  if (qty < 1) return veto("qty_below_one");
  const cost = L.mul(qty);
  operands.cost = cost.toString();
  if (V.add(cost).gt(k.mul(E))) return veto("projected_exposure_over_cap");
  if (C.sub(R).sub(F).sub(cost).lt(B)) return veto("reserve_breach");
  return { qty, veto: null, operands };
}
