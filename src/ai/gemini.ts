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
      config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: schema, temperature: 0, maxOutputTokens: 2048, abortSignal: AbortSignal.timeout(30000) },
    });
    const block = r.promptFeedback?.blockReason || (r.candidates?.[0]?.finishReason && !["STOP", "MAX_TOKENS"].includes(String(r.candidates[0].finishReason)) ? r.candidates[0].finishReason : null);
    if (block) throw Object.assign(new Error(`blocked:${block}`), { permanent: true });
    return { text: r.text ?? "", usage: r.usageMetadata ?? {} };
  };
}

/** Cached, bounded, validated model call. Returns null output when invalid; throws ModelUnavailable on dependency failure. */
export async function callModel<T>(ctx: ModelCtx, purpose: "news" | "policy" | "probe", promptVersion: string, system: string, input: object, jsonSchema: object, zod: z.ZodType<T>) {
  if (!ctx.model || (!ctx.apiKey && !ctx.generate)) throw new ModelUnavailable("model not configured");
  const inputText = JSON.stringify(input);
  const inputHash = await sha256(inputText);
  const cacheKey = await sha256([purpose, promptVersion, ctx.model, inputHash].join("|"));
  const cached = await one<any>(ctx.db, "select * from model_calls where env=$1 and cache_key=$2", [ctx.env, cacheKey]);
  if (cached) return { output: cached.valid ? (cached.output as T) : null, callId: Number(cached.id), cached: true, error: cached.validation_error as string | null };
  const gen = ctx.generate ?? realGenerate(ctx.apiKey!);
  let lastErr: any;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { text, usage } = await gen({ model: ctx.model, system, input: inputText, schema: jsonSchema });
      let output: unknown = null, valid = false, verr: string | null = null;
      try { const parsed = zod.safeParse(JSON.parse(text)); valid = parsed.success; output = parsed.success ? parsed.data : JSON.parse(text); verr = parsed.success ? null : parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}:${i.message}`).join("; "); }
      catch { verr = "invalid_json"; }
      const cost = ctx.price ? modelCost(usage, ctx.price).toString() : null;
      const row = await one<{ id: number }>(ctx.db, `insert into model_calls(env,purpose,cache_key,model,prompt_version,input_hash,output,valid,validation_error,usage,cost_usd,price_version)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (env,cache_key) do update set env=excluded.env returning id`,
        [ctx.env, purpose, cacheKey, ctx.model, promptVersion, inputHash, output === null ? null : JSON.stringify(output), valid, verr, JSON.stringify(usage), cost, ctx.price?.version ?? null]);
      return { output: valid ? (output as T) : null, callId: Number(row!.id), cached: false, error: verr };
    } catch (e: any) {
      lastErr = e;
      const status = e?.status ?? e?.code;
      if (e?.permanent || status === 400 || status === 403 || status === 404) break;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt + Math.random() * 250));
    }
  }
  throw new ModelUnavailable(String(lastErr?.message ?? lastErr).slice(0, 300));
}
