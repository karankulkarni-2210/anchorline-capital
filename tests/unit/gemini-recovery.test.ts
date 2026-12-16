import { describe, it, expect, beforeEach } from "vitest";
import { z } from "zod";
import { testDb } from "../helpers.ts";
import { callModel, diagnose, ModelUnavailable, type Generate } from "../../src/ai/gemini.ts";
import type { Db } from "../../src/db/index.ts";

// Expected before running (16 Dec recovery): a cut-off answer is retried once and recovers with both attempts' tokens
// counted; a second cut-off is recorded as OUTPUT_TRUNCATED; a schema-valid answer is never retried; provider
// failures surface a specific code. Isolated PGlite, no network.
const Out = z.object({ verdict: z.enum(["candidate", "skip"]) }).strict();
const good = JSON.stringify({ verdict: "skip" });
const cut = (n: number) => ({ text: '{"verd', usage: { promptTokenCount: 100, thoughtsTokenCount: n, candidatesTokenCount: 5, finishReason: "MAX_TOKENS" } });
let db: Db;
beforeEach(async () => { db = await testDb(); });
const ctx = (gen: Generate) => ({ db, env: "fixture", model: "m", generate: gen });
const seq = (...answers: any[]) => { let i = 0; const calls = { n: 0 }; const gen: Generate = async () => { calls.n++; const a = answers[Math.min(i++, answers.length - 1)]; if (a instanceof Error) throw a; return a; }; return { gen, calls }; };

describe("Gemini answer diagnostics and bounded recovery", () => {
  it("classifies unusable text precisely", () => {
    expect(diagnose("", { finishReason: "MAX_TOKENS" })).toBe("OUTPUT_TRUNCATED");
    expect(diagnose("  ", {})).toBe("EMPTY_RESPONSE");
    expect(diagnose('{"a":', { finishReason: "MAX_TOKENS" })).toBe("OUTPUT_TRUNCATED");
    expect(diagnose("```json\n{}\n```", { finishReason: "STOP" })).toBe("INVALID_JSON");
    expect(diagnose("{}", {})).toBeNull();
  });
  it("a cut-off answer is retried once and recovers; tokens of both attempts are recorded", async () => {
    const { gen, calls } = seq(cut(1967), { text: good, usage: { promptTokenCount: 100, thoughtsTokenCount: 300, candidatesTokenCount: 10, finishReason: "STOP" } });
    const r = await callModel(ctx(gen), "news", "t1", "sys", { x: 1 }, {}, Out);
    expect(calls.n).toBe(2); expect(r.output).toEqual({ verdict: "skip" }); expect(r.error).toBeNull();
    const row = (await db.query<any>("select valid, validation_error, usage from model_calls where id=$1", [r.callId]))[0];
    expect(row.valid).toBe(true); expect(row.validation_error).toBe("RECOVERED_AFTER_OUTPUT_TRUNCATED");
    expect(row.usage.promptTokenCount).toBe(200); expect(row.usage.thoughtsTokenCount).toBe(2267);
  });
  it("a second cut-off is a recorded OUTPUT_TRUNCATED failure, not a third call", async () => {
    const { gen, calls } = seq(cut(2000), cut(2000), { text: good, usage: {} });
    const r = await callModel(ctx(gen), "news", "t1", "sys", { x: 2 }, {}, Out);
    expect(calls.n).toBe(2); expect(r.output).toBeNull(); expect(r.error).toMatch(/^OUTPUT_TRUNCATED/);
  });
  it("a schema mismatch is recorded with its code and never retried", async () => {
    const { gen, calls } = seq({ text: JSON.stringify({ verdict: "buy" }), usage: { finishReason: "STOP" } }, { text: good, usage: {} });
    const r = await callModel(ctx(gen), "news", "t1", "sys", { x: 3 }, {}, Out);
    expect(calls.n).toBe(1); expect(r.output).toBeNull(); expect(r.error).toMatch(/^SCHEMA_MISMATCH/);
  });
  it("rate limiting and safety blocks surface specific codes; a block is not retried", async () => {
    const rl = seq(Object.assign(new Error("quota exceeded"), { status: 429 }));
    await expect(callModel(ctx(rl.gen), "news", "t1", "sys", { x: 4 }, {}, Out)).rejects.toThrow(/^RATE_LIMITED/);
    expect(rl.calls.n).toBe(3);
    const blk = seq(Object.assign(new Error("blocked:SAFETY"), { permanent: true }));
    await expect(callModel(ctx(blk.gen), "news", "t1", "sys", { x: 5 }, {}, Out)).rejects.toBeInstanceOf(ModelUnavailable);
    expect(blk.calls.n).toBe(1);
  });
  it("a cut-off answer followed by a provider outage still records the billed tokens, and does not poison the cache", async () => {
    const { gen } = seq(cut(1967), Object.assign(new Error("unavailable"), { status: 503 }));
    await expect(callModel(ctx(gen), "news", "t1", "sys", { x: 7 }, {}, Out)).rejects.toThrow(/^PROVIDER_ERROR/);
    const rows = await db.query<any>("select valid, usage, cache_key from model_calls");
    expect(rows.length).toBe(1); expect(rows[0].valid).toBe(false); expect(rows[0].usage.thoughtsTokenCount).toBe(1967); expect(rows[0].cache_key).toMatch(/:failed:/);
    const ok = seq({ text: good, usage: {} });
    expect((await callModel(ctx(ok.gen), "news", "t1", "sys", { x: 7 }, {}, Out)).output).toEqual({ verdict: "skip" });
  });
  it("an identical input is served from cache: no second billing", async () => {
    const { gen, calls } = seq({ text: good, usage: {} });
    await callModel(ctx(gen), "news", "t1", "sys", { x: 6 }, {}, Out);
    const again = await callModel(ctx(gen), "news", "t1", "sys", { x: 6 }, {}, Out);
    expect(calls.n).toBe(1); expect(again.cached).toBe(true);
  });
});
