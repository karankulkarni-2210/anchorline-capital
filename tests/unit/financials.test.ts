import { describe, it, expect } from "vitest";
import { D } from "../../src/money.ts";
import { contractTerms, contractMaterial, pickAnnualRevenue } from "../../src/feeds/financials.ts";
import { newsRoute } from "../../src/strategy/route.ts";
import { toPassages } from "../../src/feeds/evidence.ts";

const fy = (val: number, start: string, end: string, filed: string, form = "10-K") => ({ val, start, end, filed, form, accn: "0000000000-26-000001" });
const facts = { facts: { "us-gaap": { Revenues: { units: { USD: [fy(1e9, "2024-01-01", "2024-12-31", "2025-02-20"), fy(2e9, "2025-01-01", "2025-12-31", "2026-02-20"), fy(5e8, "2025-10-01", "2025-12-31", "2026-02-20", "10-Q"), fy(9e9, "2026-01-01", "2026-12-31", "2027-02-20")] } } } } };
const rev = (asOf: string) => ({ ...pickAnnualRevenue(facts, new Date(asOf))!, url: "u" });

describe("contract materiality (spec: >= 5% of last reported annual revenue)", () => {
  it("annual revenue: latest full year filed before the decision; no quarters, no future filings", () => {
    expect(rev("2026-12-16").usd.toNumber()).toBe(2e9);
    expect(rev("2026-01-15").usd.toNumber()).toBe(1e9); // FY2025 10-K not yet filed: no look-ahead
  });
  it("parses units and terms; rejects non-USD", () => {
    expect(contractTerms("a $1.2 billion five-year contract").usd!.toNumber()).toBe(1.2e9);
    expect(contractTerms("a $1.2 billion five-year contract").years!.toNumber()).toBe(5);
    expect(contractTerms("$250 million over 18 months").years!.toNumber()).toBe(1.5);
    expect(contractTerms("C$500 million three-year deal").usd).toBeNull();
    expect(contractTerms("€500 million three-year deal").usd).toBeNull();
  });
  it("annualises and compares at exactly 5%", () => {
    expect(contractMaterial("a $300 million three-year contract", rev("2026-12-16")).material).toBe(true);
    expect((contractMaterial("a $300 million three-year contract", rev("2026-12-16")) as any).share.toNumber()).toBe(0.05);
    expect(contractMaterial("a $299 million three-year contract", rev("2026-12-16")).reason).toBe("contract_below_5pct_revenue");
  });
  it("fails closed on missing value, term or revenue", () => {
    expect(contractMaterial("a multi-year partnership", rev("2026-12-16")).reason).toBe("contract_value_undisclosed");
    expect(contractMaterial("a $900 million multi-year agreement", rev("2026-12-16")).reason).toBe("contract_term_unstated");
    // owner decision: no stated term → total value vs annual revenue (QBTS: $15M vs $24.587M = 61%)
    expect(contractMaterial("a $900 million agreement", rev("2026-12-16")).reason).toBe("contract_material");
    expect(contractMaterial("a $99 million agreement", rev("2026-12-16")).reason).toBe("contract_below_5pct_revenue");
    expect(contractMaterial("agreement to purchase a D-Wave 17-qubit gate-model quantum computer for $15 million", { ...rev("2026-12-16"), usd: D(24587000) }).reason).toBe("contract_material");
    expect(contractMaterial("a $900 million two-year agreement", null).reason).toBe("annual_revenue_unavailable");
  });
  it("route: only a verified material contract proceeds", () => {
    const P = toPassages("ACME Inc. (NASDAQ: ACME) signed a $400 million two-year supply contract with a federal agency.");
    const out = { eventId: "1", verdict: "candidate" as const, issuerId: "ACME", category: "contract" as const, direction: "positive" as const, materialEvent: true, passageIds: ["P001"], quote: "signed a $400 million two-year supply contract", mechanism: "m", invalidation: "i", uncertainty: "u", reasonCode: "r" };
    expect(newsRoute(out, "ACME", P).reason).toBe("contract_threshold_unverified");
    expect(newsRoute(out, "ACME", P, contractMaterial(out.quote, rev("2026-12-16"))).route).toBe("proceed");
    expect(newsRoute(out, "ACME", P, contractMaterial(out.quote, null)).reason).toBe("annual_revenue_unavailable");
  });
});

describe("checker V4 findings: parsed from whole passages, ambiguity fails closed", () => {
  const R = { usd: D(1e9), tag: "Revenues", start: "2025-01-01", end: "2025-12-31", filed: "2026-02-20", accn: "x", form: "10-K", url: "u" };
  const m = (t: string) => contractMaterial(t, R);
  it("#1 a 10-year term is never read as 0-year; 36-month never as 6-month", () => {
    expect(m("a 10-year contract valued at $150 million").material).toBe(false);
    expect(m("a 36-month contract valued at $150 million").reason).toBe("contract_material"); // 150/3 = 50m = 5%
    expect(m("a 36-month contract valued at $149 million").material).toBe(false);
  });
  it("#2/#4 non-USD in any form is rejected", () => {
    for (const t of ["a C$500 million, two-year contract", "$500 million (CAD) three-year agreement", "A$500 million two-year deal", "€500 million two-year deal"]) expect(m(t).reason).toBe("contract_currency_not_usd");
  });
  it("#3 more than one dollar figure is ambiguous", () => expect(m("The $2 billion company won a two-year $20 million deal").reason).toBe("contract_value_ambiguous"));
  it("#5 several terms are ambiguous; ceilings are not values", () => {
    expect(m("one year after its IPO, won a $60 million three-year award").reason).toBe("contract_term_ambiguous");
    expect(m("an IDIQ with a ceiling of up to $500 million over five years").reason).toBe("contract_value_ceiling");
  });
  it("#6 malformed dates are rejected", () => expect(pickAnnualRevenue({ facts: { "us-gaap": { Revenues: { units: { USD: [{ val: 5, start: "bad", end: "bad2", filed: "2026-01-01", form: "10-K" }] } } } } }, new Date("2026-12-16"))).toBeNull());
  it("US$ is USD", () => expect(m("a US$120 million two-year contract").reason).toBe("contract_material"));
});
