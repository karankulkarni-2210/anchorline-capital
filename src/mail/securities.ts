/** Deterministic company-name / ticker candidates for a policy email, from the broker's own asset list.
 *  The model only chooses among these; it never invents a ticker. An empty list means a named company goes to review. */
export interface Security { symbol: string; name: string }
const SUFFIX = /\b(common stock|ordinary shares?|class [a-z]( common stock)?|american depositary shares?|depositary shares?|units?|warrants?|incorporated|inc|corp(oration)?|company|co|holdings?|ltd|limited|plc|group|n\.?v|s\.?a|the)\b/g;
export function coreName(name: string): string {
  return name.toLowerCase().replace(/\(the\)/g, " ").replace(/[.,&'()\-]/g, " ").replace(SUFFIX, " ").replace(/\s+/g, " ").trim();
}
const NOT_COMMON = /\b(ETF|ETN|Fund|Trust|Warrant|Warrants|Units?|Rights?|Notes?|Preferred|Depositary|SPAC|Acquisition Corp)\b/i;
export function matchSecurities(text: string, assets: any[], max = 8): Security[] {
  const lower = ` ${text.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ")} `;
  const tickers = new Set(text.match(/\b[A-Z]{1,5}(\.[A-Z])?\b/g) ?? []);
  const hits: { s: Security; rank: number }[] = [];
  for (const a of assets) {
    if (!a?.tradable || a.status !== "active" || /OTC/i.test(a.exchange ?? "") || NOT_COMMON.test(a.name ?? "")) continue;
    const core = coreName(a.name ?? "");
    const byName = core.length >= 4 && lower.includes(` ${core} `);
    const byTicker = a.symbol.length >= 2 && tickers.has(a.symbol);
    if (byName || byTicker) hits.push({ s: { symbol: a.symbol, name: a.name }, rank: byTicker ? 0 : 1 - core.length / 100 });
  }
  return hits.sort((x, y) => x.rank - y.rank).slice(0, max).map((h) => h.s);
}
