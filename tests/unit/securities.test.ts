import { describe, it, expect } from "vitest";
import { matchSecurities, coreName } from "../../src/mail/securities.ts";

const A = [
  { symbol: "TSLA", name: "Tesla, Inc. Common Stock", tradable: true, status: "active", exchange: "NASDAQ" },
  { symbol: "BA", name: "Boeing Company (The) Common Stock", tradable: true, status: "active", exchange: "NYSE" },
  { symbol: "NVDA", name: "NVIDIA Corporation Common Stock", tradable: true, status: "active", exchange: "NASDAQ" },
  { symbol: "TSLQ", name: "Tesla Daily Inverse ETF", tradable: true, status: "active", exchange: "NASDAQ" },
  { symbol: "BOEX", name: "Boeing Otc Lookalike", tradable: true, status: "active", exchange: "OTC" },
  { symbol: "CO", name: "Co Something Inc", tradable: true, status: "active", exchange: "NYSE" },
];
describe("matchSecurities", () => {
  it("maps company names and tickers to broker symbols, skipping ETFs, OTC and too-short names", () => {
    expect(coreName("Boeing Company (The) Common Stock")).toBe("boeing");
    expect(matchSecurities("Don't buy any more Tesla.", A).map((s) => s.symbol)).toEqual(["TSLA"]);
    expect(matchSecurities("Just stop buying Boeing.", A).map((s) => s.symbol)).toEqual(["BA"]);
    expect(matchSecurities("Go all in on NVDA", A).map((s) => s.symbol)).toEqual(["NVDA"]);
    expect(matchSecurities("Thanks, looks good", A)).toEqual([]);
  });
  it("needs a whole-word match", () => {
    expect(matchSecurities("Teslafication is a word", A)).toEqual([]);
  });
});
