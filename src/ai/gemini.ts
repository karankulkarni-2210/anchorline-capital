import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import { modelCost, type ModelPrice } from "../accounting/costs.ts";
import { sha256 } from "../util.ts";

export interface ModelCtx { db: Db; env: string; apiKey?: string; model?: string; price?: ModelPrice & { version: string }; generate?: Generate; }
export type Generate = (a: { model: string; system: string; input: string; schema: object }) => Promise<{ text: string; usage: any }>;

export class ModelUnavailable extends Error {}

function realGenerate(apiKey: string): Generate {
  const ai = new GoogleGenAI({ apiKey });
  return async ({ model, system, input, schema }) => {
    const r = await ai.models.generateContent({
      model, contents: input,
      config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: schema, temperature: 0, maxOutputTokens: 8192, abortSignal: AbortSignal.timeout(30000) },
      // 30 s x at most 4 attempts stays inside the 180 s news lease.
      // 8192: thinking tokens count against this cap; at 2048 a 16 Dec call spent 1,967 on thinking and its JSON was cut off.
    });
    const block = r.promptFeedback?.blockReason || (r.candidates?.[0]?.finishReason && !["STOP", "MAX_TOKENS"].includes(String(r.candidates[0].finishReason)) ? r.candidates[0].finishReason : null);
    if (block) throw Object.assign(new Error(`blocked:${block}`), { permanent: true });
    return { text: r.text ?? "", usage: { ...(r.usageMetadata ?? {}), finishReason: r.candidates?.[0]?.finishReason ?? null } };
  };
}

const STRUCTURAL = new Set(["OUTPUT_TRUNCATED", "EMPTY_RESPONSE", "INVALID_JSON"]);
/** Machine-readable reason a model answer is unusable before schema validation, or null when it parses. */
export function diagnose(text: string, usage: any): string | null {
  if (!text || !text.trim()) return usage?.finishReason === "MAX_TOKENS" ? "OUTPUT_TRUNCATED" : "EMPTY_RESPONSE";
  try { JSON.parse(text); return null; } catch { return usage?.finishReason === "MAX_TOKENS" ? "OUTPUT_TRUNCATED" : "INVALID_JSON"; }
}
export function providerCode(e: any): string {
  const s = Number(e?.status ?? e?.code), m = String(e?.message ?? e);
  if (m.startsWith("blocked:")) return "SAFETY_BLOCKED";
  if (s === 429 || /quota|rate/i.test(m)) return "RATE_LIMITED";
  if (s === 404 || /not found/i.test(m)) return "MODEL_UNAVAILABLE";
  if (/timeout|abort/i.test(m)) return "PROVIDER_TIMEOUT";
  return s >= 500 ? "PROVIDER_ERROR" : "PROVIDER_FAILURE";
}
/** Token counts summed across attempts so a retry's cost is never lost (non-numeric fields keep the last value). */
function addUsage(a: any, b: any) { const o: any = { ...a, ...b }; for (const k of Object.keys(b ?? {})) if (typeof b[k] === "number" && typeof a?.[k] === "number") o[k] = a[k] + b[k]; return o; }

/** Cached, bounded, validated model call. Returns null output when invalid; throws ModelUnavailable on dependency failure. */
export async function callModel<T>(ctx: ModelCtx, purpose: "news" | "policy" | "probe", promptVersion: string, system: string, input: object, jsonSchema: object, zod: z.ZodType<T>) {
  if (!ctx.model || (!ctx.apiKey && !ctx.generate)) throw new ModelUnavailable("model not configured");
  const inputText = JSON.stringify(input);
  const inputHash = await sha256(inputText);
  const cacheKey = await sha256([purpose, promptVersion, ctx.model, inputHash].join("|"));
  const cached = await one<any>(ctx.db, "select * from model_calls where env=$1 and cache_key=$2", [ctx.env, cacheKey]);
  if (cached) return { output: cached.valid ? (cached.output as T) : null, callId: Number(cached.id), cached: true, error: cached.validation_error as string | null };
  const gen = ctx.generate ?? realGenerate(ctx.apiKey!);
  let lastErr: any, usage: any = {}, structuralRetried = false, firstDiag: string | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { text, usage: u } = await gen({ model: ctx.model, system, input: inputText, schema: jsonSchema });
      usage = addUsage(usage, u);
      let output: unknown = null, valid = false, verr: string | null = null;
      const diag = diagnose(text, u);
      if (diag) verr = diag;
      else { const parsed = zod.safeParse(JSON.parse(text)); valid = parsed.success; output = parsed.success ? parsed.data : JSON.parse(text); verr = parsed.success ? null : "SCHEMA_MISMATCH: " + parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}:${i.message}`).join("; "); }
      // One structural retry only (cut-off, empty or unparsable output), never for a schema-valid answer we dislike.
      if (!valid && !structuralRetried && verr && STRUCTURAL.has(verr.split(":")[0])) { structuralRetried = true; firstDiag = verr; continue; }
      if (firstDiag) verr = valid ? `RECOVERED_AFTER_${firstDiag.split(":")[0]}` : `${verr} (after retry; first ${firstDiag.split(":")[0]})`;
      const cost = ctx.price ? modelCost(usage, ctx.price).toString() : null;
      const row = await one<{ id: number }>(ctx.db, `insert into model_calls(env,purpose,cache_key,model,prompt_version,input_hash,output,valid,validation_error,usage,cost_usd,price_version)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (env,cache_key) do update set env=excluded.env returning id`,
        [ctx.env, purpose, cacheKey, ctx.model, promptVersion, inputHash, output === null ? null : JSON.stringify(output), valid, verr, JSON.stringify(usage), cost, ctx.price?.version ?? null]);
      return { output: valid ? (output as T) : null, callId: Number(row!.id), cached: false, error: valid ? null : verr };
    } catch (e: any) {
      lastErr = e;
      const status = e?.status ?? e?.code;
      if (e?.permanent || status === 400 || status === 403 || status === 404) break;
      if (attempt >= 2) break; // at most 3 transient attempts
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt + Math.random() * 250));
    }
  }
  const code = providerCode(lastErr);
  // Tokens already billed by an earlier attempt are recorded under a one-off key, so cost is never lost and the
  // real cache key stays free for a later retry.
  if (Object.values(usage).some((v) => typeof v === "number" && v > 0)) await ctx.db.query(`insert into model_calls(env,purpose,cache_key,model,prompt_version,input_hash,output,valid,validation_error,usage,cost_usd,price_version)
    values ($1,$2,$3,$4,$5,$6,null,false,$7,$8,$9,$10) on conflict (env,cache_key) do nothing`,
    [ctx.env, purpose, `${cacheKey}:failed:${Date.now()}`, ctx.model, promptVersion, inputHash, `${code} (billed earlier attempt)`, JSON.stringify(usage), ctx.price ? modelCost(usage, ctx.price).toString() : null, ctx.price?.version ?? null]);
  throw new ModelUnavailable(`${code}: ${String(lastErr?.message ?? lastErr).slice(0, 280)}`);
}
