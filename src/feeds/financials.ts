import { D, Decimal } from "../money.ts";
import { secGet, cikToTicker } from "./sec.ts";

/** Contract materiality (spec/strategy.md): contract value >= 5% of last reported annual revenue, compatible currency
 *  and period. Value and term are parsed deterministically from the grounded quote, never taken from the model; revenue
 *  comes from SEC Company Facts, only from annual reports filed before the decision. Anything missing fails closed. */
export const CONTRACT_MIN_SHARE = D("0.05");
const REV_TAGS = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax"];
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };

export interface Revenue { usd: Decimal; tag: string; start: string; end: string; filed: string; accn: string; form: string; url: string }

/** The latest full fiscal year (350–380 days) of consolidated revenue in USD from a 10-K/20-F/40-F filed on or before asOf. */
export function pickAnnualRevenue(facts: any, asOf: Date): Omit<Revenue, "url"> | null {
  const asOfDay = asOf.toISOString().slice(0, 10);
  let best: Omit<Revenue, "url"> | null = null;
  for (const tag of REV_TAGS) {
    for (const f of facts?.facts?.["us-gaap"]?.[tag]?.units?.USD ?? []) {
      if (!/^(10-K|20-F|40-F)/.test(f.form ?? "") || !f.start || !f.end || !f.filed || f.filed > asOfDay || f.segment) continue;
      const days = (Date.parse(f.end) - Date.parse(f.start)) / 86_400_000;
      if (!Number.isFinite(days) || days < 350 || days > 380 || !(Number(f.val) > 0)) continue;
      if (!best || f.end > best.end || (f.end === best.end && f.filed > best.filed)) best = { usd: D(f.val), tag, start: f.start, end: f.end, filed: f.filed, accn: f.accn, form: f.form };
    }
  }
  return best;
}

export async function annualRevenue(symbol: string, asOf: Date, ua: string, fetchImpl: typeof fetch = fetch): Promise<Revenue | null> {
  const cik = [...(await cikToTicker(ua, fetchImpl)).entries()].find(([, t]) => t === symbol)?.[0];
  if (!cik) return null;
  const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`;
  const r = pickAnnualRevenue(await (await secGet(url, ua, fetchImpl)).json(), asOf);
  return r && { ...r, url };
}

/** USD amount and term stated in the cited passages (whole document text, never the model's quote, so a quote cut
 *  mid-number or mid-currency cannot change them). Exactly one amount and one term, else ambiguous: fail closed. */
const AMT = /(^|[^A-Za-z$])(US)?\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(billion|million|thousand|bn|mn|m|b)?\b/gi;
const TERM = /\b(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)[-\s](?:and[-\s]a[-\s]half[-\s])?(year|month)s?\b/gi;
export function contractTerms(text: string): { usd: Decimal | null; years: Decimal | null; reason?: string } {
  const amts = [...text.matchAll(AMT)].filter((m) => !/[A-Za-z]$/.test(m[1] ?? ""));
  const terms = [...text.matchAll(TERM)];
  if (/(?<![A-Za-z])(C|A|NZ|HK|S|R|MX)\$|[€£¥₹]|\b(CAD|AUD|EUR|GBP|JPY|INR|CHF|CNY|Canadian dollars?|Australian dollars?)\b/.test(text)) return { usd: null, years: null, reason: "contract_currency_not_usd" };
  if (amts.length !== 1) return { usd: null, years: null, reason: amts.length ? "contract_value_ambiguous" : "contract_value_undisclosed" };
  const m = amts[0];
  if (/\b(up to|as much as|ceiling|potential(ly)?|maximum|could reach)\s*(of\s*)?$/i.test(text.slice(0, m.index! + m[1].length))) return { usd: null, years: null, reason: "contract_value_ceiling" };
  const unit = (m[4] ?? "").toLowerCase();
  const usd = D(m[3].replace(/,/g, "")).mul(unit.startsWith("b") ? 1e9 : unit.startsWith("m") ? 1e6 : unit === "thousand" ? 1e3 : 1);
  if (terms.length > 1) return { usd, years: null, reason: "contract_term_ambiguous" };
  let years: Decimal | null = null;
  if (terms.length === 1) {
    const y = terms[0];
    const n = D(NUM[y[1].toLowerCase()] ?? y[1]).add(/and[-\s]a[-\s]half/i.test(y[0]) ? 0.5 : 0);
    years = y[2].toLowerCase() === "month" ? n.div(12) : n;
    if (years.lte(0)) return { usd, years: null, reason: "contract_term_unstated" };
  }
  return { usd, years };
}

/** Annual contract value = value / max(1, term years), or the total value when no term is stated. No USD value: not material. */
export function contractMaterial(text: string, revenue: Revenue | null) {
  const t = contractTerms(text);
  if (t.reason) return { material: false, reason: t.reason, usd: t.usd, years: t.years } as const;
  if (!t.usd) return { material: false, reason: "contract_value_undisclosed", ...t } as const;
  // Owner decision 16 Dec 2026: no stated term → compare the total value (one-off sale/order). "Multi-year" with no
  // number still fails closed, because the text says the value spans more than one year.
  if (!t.years && /\bmulti-?\s?year\b/i.test(text)) return { material: false, reason: "contract_term_unstated", ...t } as const;
  if (!revenue) return { material: false, reason: "annual_revenue_unavailable", ...t } as const;
  const annual = t.years ? t.usd.div(Decimal.max(1, t.years)) : t.usd;
  const share = annual.div(revenue.usd);
  return { material: share.gte(CONTRACT_MIN_SHARE), reason: share.gte(CONTRACT_MIN_SHARE) ? "contract_material" : "contract_below_5pct_revenue", ...t, annualUsd: annual, share } as const;
}
