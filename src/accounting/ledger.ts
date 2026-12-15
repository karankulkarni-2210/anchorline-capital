import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import type { Config } from "../config.ts";

const FREE = [
  { category: "data", item: "alpaca-market-data", evidence: "Alpaca Basic (free) plan: IEX real-time, SIP history >15 min" },
  { category: "email", item: "gmail-smtp-imap", evidence: "Personal Gmail with App Password; no per-message charge" },
  { category: "compute", item: "supabase-edge-functions", evidence: "Supabase Free plan: 500k invocations/month included" },
] as const;

/** Daily ledger by ET date. Model cost is usage × list price (estimated until billing confirms); unknown stays null, never $0. */
export async function accrueCosts(db: Db, env: string, etDate: string, cfg: Config) {
  const m = await one<any>(db, `select count(*)::int calls, sum(cost_usd) usd, count(*) filter (where cost_usd is null)::int unpriced, max(price_version) pv,
    sum(coalesce((usage->>'promptTokenCount')::numeric,0)) pin, sum(coalesce((usage->>'candidatesTokenCount')::numeric,0) + coalesce((usage->>'thoughtsTokenCount')::numeric,0)) pout
    from model_calls where env=$1 and (created_at at time zone 'America/New_York')::date = $2::date`, [env, etDate]);
  const up = (category: string, item: string, units: unknown, unit: string | null, amount: unknown, status: string, source: string | null, evidence: string | null) =>
    db.query(`insert into costs(env, et_date, category, item, units, unit, amount_usd, status, rate_source, effective_date, evidence) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,$10)
      on conflict (env, et_date, category, item) do update set units=excluded.units, amount_usd=excluded.amount_usd, status=excluded.status, rate_source=excluded.rate_source, evidence=excluded.evidence`,
      [env, etDate, category, item, units, unit, amount, status, source, evidence]);
  await up("model", `gemini:${cfg.GEMINI_MODEL ?? "unset"}`, m.calls, "calls", m.unpriced > 0 ? null : (m.usd ?? 0), m.unpriced > 0 ? "unknown" : "estimated", m.pv, `${m.pin ?? 0} input / ${m.pout ?? 0} output+thinking tokens; billing tier not verified`);
  for (const f of FREE) await up(f.category, f.item, null, null, 0, "actual", "provider free plan", f.evidence);
  const host = cfg.DAILY_HOSTING_USD, dbc = cfg.DAILY_DATABASE_USD;
  await up("hosting", "vercel-hobby", null, null, host ?? null, host !== undefined ? "actual" : "unknown", "DAILY_HOSTING_USD", "Vercel Hobby plan");
  await up("database", "supabase-postgres", null, null, dbc ?? null, dbc !== undefined ? "actual" : "unknown", "DAILY_DATABASE_USD", "Supabase Free plan");
}
