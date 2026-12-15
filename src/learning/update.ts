import { D, Decimal } from "../money.ts";
export const WEIGHT_FORMULA = "weight-v1:clamp(0.65,1.15,2*(W+3)/(W+L+6))";
export function sourceWeight(wins: number, losses: number): Decimal {
  const w = D(2).mul(wins + 3).div(wins + losses + 6);
  return Decimal.min(D("1.15"), Decimal.max(D("0.65"), w));
}
export function outcomeOf(realizedPnl: Decimal.Value): "win" | "loss" | "tie" {
  const p = D(realizedPnl);
  return p.gt(0) ? "win" : p.lt(0) ? "loss" : "tie";
}
