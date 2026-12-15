import { describe, it, expect } from "vitest";
import { testDb } from "../helpers.ts";

describe("schema", () => {
  it("migrates and enforces append-only audit", async () => {
    const db = await testDb();
    await db.query("insert into audit(actor, action) values ('t','x')");
    await expect(db.query("update audit set actor='y'")).rejects.toThrow(/append-only/);
    const src = await db.query("select id from sources order by id");
    expect(src.map((r) => r.id)).toEqual(["alpaca:benzinga", "sec:edgar"]);
  });
});
