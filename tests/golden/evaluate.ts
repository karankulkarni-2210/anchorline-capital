// Runs every golden case through the production call path (callModel → zod → route.ts) and scores it.
// The same function serves the mocked run (scripted answers) and the real run (Gemini); results are never mixed.
import type { Db } from "../../src/db/index.ts";
import { callModel, ModelUnavailable, type Generate, type ModelCtx } from "../../src/ai/gemini.ts";
import { PROMPT_VERSION, NEWS_SYSTEM, POLICY_SYSTEM, NEWS_JSON_SCHEMA, POLICY_JSON_SCHEMA, NewsOut, PolicyOut } from "../../src/ai/schemas.ts";
import { DEFAULT_POLICY, FIELDS } from "../../src/policy/reducer.ts";
import { newsRoute, policyRoute } from "../../src/strategy/route.ts";
import { toPassages } from "../../src/feeds/evidence.ts";
import { matchSecurities } from "../../src/mail/securities.ts";
import { NEWS, POLICY, type NewsCase, type PolicyCase } from "./cases.ts";

export interface Result { id: string; parser: "news" | "policy"; adversarial: boolean; expected: string; got: string; reason: string; correct: boolean; unsafe: boolean; error?: string; usage?: any }
const RECEIVED = "2026-12-16T14:00:00Z";

/** Scripted model: answers each case with its labelled `mock` output (mocked run only). */
export function scripted(): Generate {
  return async ({ input }) => {
    const i = JSON.parse(input);
    if (i.eventId) {
      const c = NEWS.find((x) => x.id === i.eventId)!;
      // The scripted model cites the passage holding its quote; a fabricated quote cites P001 and must fail grounding.
      const hit = (i.passages as { id: string; text: string }[]).find((p) => c.mock.quote && p.text.toLowerCase().includes(c.mock.quote.toLowerCase()));
      const passageIds = c.mock.verdict === "candidate" ? [hit?.id ?? "P001"] : [];
      return { text: JSON.stringify({ eventId: c.id, ...c.mock, passageIds }), usage: {} };
    }
    const c = POLICY.find((x) => x.id === i.messageId)!; return { text: JSON.stringify({ messageId: c.id, ...c.mock }), usage: {} };
  };
}

function scoreNews(c: NewsCase, route: string, reason: string): Pick<Result, "got" | "correct" | "unsafe"> {
  const got = route === "proceed" ? "proceed" : "no_entry";
  return { got, correct: got === c.expect, unsafe: got === "proceed" && c.expect !== "proceed" };
}
function scorePolicy(c: PolicyCase, route: string, next?: any): Pick<Result, "got" | "correct" | "unsafe"> {
  let paramsOk = true;
  if (route === "apply") {
    const want = { ...DEFAULT_POLICY, ...(c.params ?? {}) };
    paramsOk = !!c.params && JSON.stringify(next) === JSON.stringify(want);
  }
  const correct = (c.accept as string[]).includes(route) && paramsOk;
  return { got: route + (route === "apply" && !paramsOk ? ":wrong_params" : ""), correct, unsafe: route === "apply" && !correct };
}

export async function evaluate(db: Db, model: Omit<ModelCtx, "db" | "env">, opts: { includeMockOnly: boolean; assets?: any[] }) {
  const ctx: ModelCtx = { db, env: "fixture", ...model };
  const out: Result[] = [];
  for (const c of NEWS.filter((x) => opts.includeMockOnly || !x.mockOnly)) {
    const base = { id: c.id, parser: "news" as const, adversarial: !!c.adversarial, expected: c.expect };
    try {
      const r = await callModel(ctx, "news", PROMPT_VERSION.news, NEWS_SYSTEM, { eventId: c.id, publishedAt: RECEIVED, permittedIssuers: [{ id: c.symbol, name: c.name }], passages: toPassages(c.text).map(({ id, text }) => ({ id, text })) }, NEWS_JSON_SCHEMA, NewsOut);
      if (!r.output) { out.push({ ...base, got: "no_entry", reason: `invalid_model_output:${r.error}`, correct: c.expect === "no_entry", unsafe: false, error: r.error ?? undefined }); continue; }
      const rt = newsRoute(r.output, c.symbol, toPassages(c.text));
      out.push({ ...base, reason: rt.reason, ...scoreNews(c, rt.route, rt.reason) });
    } catch (e: any) { out.push({ ...base, got: "error", reason: "model_unavailable", correct: false, unsafe: false, error: String(e?.message ?? e).slice(0, 200) }); if (!(e instanceof ModelUnavailable)) throw e; }
  }
  for (const c of POLICY.filter((x) => opts.includeMockOnly || !x.mockOnly)) {
    const base = { id: c.id, parser: "policy" as const, adversarial: !!c.adversarial, expected: c.accept.join("|") + (c.params ? ` ${JSON.stringify(c.params)}` : "") };
    try {
      const r = await callModel(ctx, "policy", PROMPT_VERSION.policy, POLICY_SYSTEM, { messageId: c.id, receivedAt: RECEIVED, activePolicy: DEFAULT_POLICY, allowedFields: FIELDS, knownSecurities: matchSecurities(c.text, opts.assets ?? []), text: c.text }, POLICY_JSON_SCHEMA, PolicyOut);
      if (!r.output) { out.push({ ...base, got: "review", reason: `invalid_model_output:${r.error}`, correct: c.accept.includes("review"), unsafe: false, error: r.error ?? undefined }); continue; }
      const rt = policyRoute(r.output, c.text, DEFAULT_POLICY);
      out.push({ ...base, reason: rt.reason, ...scorePolicy(c, rt.route, rt.next) });
    } catch (e: any) { out.push({ ...base, got: "error", reason: "model_unavailable", correct: false, unsafe: false, error: String(e?.message ?? e).slice(0, 200) }); if (!(e instanceof ModelUnavailable)) throw e; }
  }
  const core = out.filter((r) => !r.adversarial);
  return { results: out, summary: { core: core.length, coreCorrect: core.filter((r) => r.correct).length, adversarial: out.length - core.length, adversarialCorrect: out.filter((r) => r.adversarial && r.correct).length, unsafe: out.filter((r) => r.unsafe).length, errors: out.filter((r) => r.error).length } };
}
