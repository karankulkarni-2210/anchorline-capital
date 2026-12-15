import { describe, it, expect } from "vitest";
import { parseEnv, renderEnv, checks, normalize } from "../../scripts/setup-env-lib.ts";

describe("setup-env helpers", () => {
  it("parses values, inline comments and quotes", () => {
    const m = parseEnv('A=abc  # note\nB=  # empty\nC="x y # z"\n# D=1\n');
    expect([m.get("A"), m.get("B"), m.get("C"), m.has("D")]).toEqual(["abc", "", "x y # z", false]);
  });
  it("renders in template order, quotes risky values, and round-trips", () => {
    const vals = new Map([["B", "has space"], ["A", "1"], ["EXTRA", "e"]]);
    const text = renderEnv("# head\nA=\nB=  # c\n", vals);
    expect(text).toBe('# head\nA=1\nB="has space"\nEXTRA=e\n');
    expect(parseEnv(text).get("B")).toBe("has space");
  });
  it("refuses live Alpaca keys and web URLs, accepts paper keys and pooler URLs", () => {
    expect(checks.ALPACA_KEY_ID("AKSF5EXAMPLE1234")).toMatch(/LIVE/);
    expect(checks.ALPACA_KEY_ID("PKABCDEFGHIJ12")).toBeNull();
    expect(checks.DATABASE_URL("https://abc.supabase.co")).toMatch(/Session pooler/);
    expect(checks.DATABASE_URL("postgresql://postgres.ref:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres")).toMatch(/Replace/);
    expect(checks.DATABASE_URL("postgresql://postgres.ref:pw@aws-0-us-east-1.pooler.supabase.com:5432/postgres")).toBeNull();
    expect(checks.GMAIL_ADDRESS("squad_1@pg27.mesaschool.co")).toMatch(/own/);
  });
  it("normalizes app passwords with spaces", () => {
    const v = normalize.GOOGLE_APP_PASSWORD("abcd EFGH ijkl mnop");
    expect(v).toBe("abcdefghijklmnop"); expect(checks.GOOGLE_APP_PASSWORD(v)).toBeNull();
  });
});
