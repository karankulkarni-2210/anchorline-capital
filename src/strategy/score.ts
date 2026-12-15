import { D, Decimal } from "../money.ts";

export interface ScoreInput {
  materialEvent: boolean;        // validated direct material event
  primary: boolean;              // primary evidence (SEC filing / issuer release)
  accountableReporting: boolean; // original accountable reporting
  ageHours: number;
  corroborated: boolean;         // independent origin, not the same syndication
  sourceWeight: Decimal.Value;
}
export const SCORE_VERSION = "score-v1";
export const SCORE_THRESHOLD = 75;

export function score(i: ScoreInput) {
  const base = (i.materialEvent ? 40 : 0) + (i.primary ? 25 : i.accountableReporting ? 15 : 0) + (i.ageHours <= 6 ? 20 : 10) + (i.corroborated ? 15 : 0);
  const adjusted = D(base).mul(i.sourceWeight);
  const shadow = D(base); // frozen weight 1, shown alongside, never trades
  const pass = (v: Decimal) => i.materialEvent && v.gte(SCORE_THRESHOLD);
  return { base, adjusted, shadow, verdict: pass(adjusted) ? "enter" : "skip", shadowVerdict: pass(shadow) ? "enter" : "skip", version: SCORE_VERSION } as const;
}
