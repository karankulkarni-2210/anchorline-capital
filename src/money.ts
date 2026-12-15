import Decimal from "decimal.js";
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });
export { Decimal };
export const D = (v: Decimal.Value) => new Decimal(v);
/** Round a buy limit UP to a valid tick (>= $1: 0.01, below: 0.0001) so it stays marketable. */
export function tickUp(price: Decimal.Value): Decimal {
  const p = D(price);
  const tick = p.gte(1) ? D("0.01") : D("0.0001");
  return p.div(tick).ceil().mul(tick);
}
export function usd(v: Decimal.Value | null | undefined): string {
  if (v === null || v === undefined) return "unavailable";
  const d = D(v);
  const s = d.abs().toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${d.isNeg() && !d.isZero() ? "−" : ""}$${s}`;
}
