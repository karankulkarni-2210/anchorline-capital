import { D, Decimal } from "../money.ts";

export interface ModelPrice { inputPerM: string; outputPerM: string; cachedInputPerM?: string; source: string; effectiveDate: string; }
export interface Usage { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number; }

/** Thinking tokens bill as output; cached tokens are a subset of prompt tokens (not double counted). */
export function modelCost(u: Usage, p: ModelPrice): Decimal {
  const cached = u.cachedContentTokenCount ?? 0;
  const freshIn = (u.promptTokenCount ?? 0) - cached;
  const out = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
  const m = D(1_000_000);
  return D(freshIn).mul(p.inputPerM).div(m).add(D(out).mul(p.outputPerM).div(m)).add(D(cached).mul(p.cachedInputPerM ?? p.inputPerM).div(m));
}

export interface CostLine { category: string; item: string; amount_usd: string | null; status: "actual" | "estimated" | "unknown"; }
/** Sum known items; unknowns are flagged, never priced at zero. */
export function sumCosts(lines: CostLine[]) {
  const known = lines.filter((l) => l.amount_usd !== null).reduce((s, l) => s.add(l.amount_usd!), D(0));
  const unknown = lines.filter((l) => l.amount_usd === null || l.status === "unknown").map((l) => `${l.category}:${l.item}`);
  return { knownSubtotal: known.toString(), unknownItems: unknown, complete: unknown.length === 0 };
}
