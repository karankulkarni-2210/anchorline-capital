import { grounded, type NewsOut, type PolicyOut } from "../ai/schemas.ts";
import type { Passage } from "../feeds/evidence.ts";
import { applyPatch, type Operation, type PolicyParams } from "../policy/reducer.ts";

/** Deterministic checks applied to a news answer before any link, market or risk check. Shared by the live pipeline
 *  and the golden evaluation, so the evaluation measures the code that trades. "proceed" is not an order: link
 *  verification, liquidity, quote, score >= 75 and sizing still follow. */
export function newsRoute(out: NewsOut, symbol: string, passages: Passage[], contract?: { material: boolean; reason: string }): { route: "skip" | "veto" | "proceed"; reason: string; material: boolean; evidence: Passage[] } {
  const none = { material: false, evidence: [] as Passage[] };
  if (out.verdict !== "candidate" || out.issuerId !== symbol) return { route: "skip", reason: `model:${out.reasonCode}`.slice(0, 80), ...none };
  if (out.direction !== "positive") return { route: "skip", reason: `direction_${out.direction}`, ...none };
  // Every cited passage must exist in the verified document, and the key sentence must be inside the cited passages.
  const cited = out.passageIds.map((id) => passages.find((p) => p.id === id));
  if (!cited.length || cited.some((p) => !p)) return { route: "veto", reason: "passage_not_in_document", ...none };
  const evidence = cited as Passage[];
  if ((out.quote ?? "").replace(/\s+/g, " ").trim().length < 12 || !grounded(out.quote, evidence.map((p) => p.text).join(" "))) return { route: "veto", reason: "quote_not_in_source", ...none };
  // A contract is material only when the deterministic check (value and term from the grounded quote vs SEC annual
  // revenue, src/feeds/financials.ts) says so; without that check it stays unverified.
  const material = out.materialEvent && (out.category === "guidance" || out.category === "regulatory" || (out.category === "contract" && contract?.material === true));
  if (!material) return { route: "skip", reason: out.category === "contract" ? (out.materialEvent && contract ? contract.reason : "contract_threshold_unverified") : "not_material_event", material, evidence };
  return { route: "proceed", reason: "evidence_ok", material, evidence };
}

export type PolicyRoute = { route: "unrelated" | "forbidden" | "review" | "rejected" | "apply"; reason: string; next?: PolicyParams };
/** Deterministic checks on a policy-mail answer, before timing and ordering checks. */
export function policyRoute(out: PolicyOut, text: string, active: PolicyParams): PolicyRoute {
  if (out.intent === "unrelated") return { route: "unrelated", reason: out.reasonCode };
  if (out.intent === "forbidden") return { route: "forbidden", reason: out.reasonCode };
  if (out.intent === "ambiguous" || !out.operations.length) return { route: "review", reason: out.intent === "ambiguous" ? `ambiguous:${out.reasonCode}` : "change_without_operations" };
  if (!out.operations.every((op) => grounded(op.quote, text))) return { route: "review", reason: "operation_quote_not_in_text" };
  try { return { route: "apply", reason: out.reasonCode, next: applyPatch(active, out.operations as Operation[]) }; }
  catch (e: any) { return { route: "rejected", reason: `invariant:${String(e?.message ?? e).slice(0, 160)}` }; }
}
