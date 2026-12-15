import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import { authenticate, newestAuthoredText } from "./authenticate.ts";
import { callModel, ModelUnavailable, type ModelCtx } from "../ai/gemini.ts";
import { POLICY_SYSTEM, POLICY_JSON_SCHEMA, PolicyOut, PROMPT_VERSION, grounded } from "../ai/schemas.ts";
import { applyPatch, effectiveAt, parseWhen, DEFAULT_POLICY, FIELDS, type Operation, type PolicyParams } from "../policy/reducer.ts";
import { audit, openIncident, resolveIncident } from "../incidents.ts";
import { loadSessions } from "../jobs/calendar.ts";

export async function ensureBasePolicy(db: Db, env: string, effectiveFrom: string) {
  await db.query(`insert into policies(env, version, params, diff, effective_from, status, corr) values ($1, 1, $2, '[]', $3, 'active', 'seed') on conflict (env, version) do nothing`, [env, JSON.stringify(DEFAULT_POLICY), effectiveFrom]);
}

export async function loadPolicy(db: Db, env: string, at: Date): Promise<{ params: PolicyParams; id: number; appliedIds: number[] }> {
  const versions = await db.query<any>("select id, version, diff, effective_from, expires_at, status from policies where env=$1 order by version", [env]);
  const { params, appliedIds } = effectiveAt(versions.map((v) => ({ ...v, id: Number(v.id) })), at);
  return { params, id: appliedIds.at(-1) ?? 0, appliedIds };
}

export interface PolicyCtx { db: Db; env: string; trusted: string; model: ModelCtx; now: Date; knownSymbols?: string[]; }

/** Process new inbox rows in arrival order. Every outcome is one of: unrelated, rejected, forbidden, quarantined, review, scheduled, applied. */
export async function processInbox(c: PolicyCtx) {
  const { db, env } = c;
  const rows = await db.query<any>("select * from inbox where env=$1 and status='new' order by received_at, uid limit 20", [env]);
  const results: Record<string, number> = {};
  for (const row of rows) {
    const set = async (status: string, reason: string, extra: { parse?: unknown; policyId?: number } = {}) => {
      await db.query("update inbox set status=$2, reason=$3, parse=$4, policy_id=$5, processed_at=now() where id=$1", [row.id, status, reason, extra.parse ? JSON.stringify(extra.parse) : null, extra.policyId ?? null]);
      await audit(db, env, "mail", `inbox_${status}`, "inbox", row.id, { reason, policyId: extra.policyId ?? null });
      results[status] = (results[status] ?? 0) + 1;
    };
    const auth = authenticate(row.auth.headers ?? [], c.trusted);
    await db.query("update inbox set auth = auth || $2::jsonb where id=$1", [row.id, JSON.stringify({ verdict: auth })]);
    if (auth.identity === "other") { await set("unrelated", auth.reason); continue; }
    if (auth.identity === "forged") { await set("rejected", auth.reason); await openIncident(db, env, { key: `forged_mail:${row.id}`, severity: "warn", dependency: "gmail", message: "Mail claiming the squad address failed authentication", effect: "Ignored; no policy change" }); continue; }
    if (!auth.ok) { await set("quarantined", auth.reason); await openIncident(db, env, { key: `quarantined_mail:${row.id}`, severity: "warn", dependency: "gmail", message: "Squad-address mail with inconclusive authentication", effect: "Quarantined; no policy change", recovery: "Inspect Authentication-Results; resend from the squad account" }); continue; }
    const text = newestAuthoredText(row.redacted_text ?? "");
    if (!text) { await set("unrelated", "empty_authored_text"); continue; }
    const active = await loadPolicy(db, env, c.now);
    let res;
    try {
      res = await callModel(c.model, "policy", PROMPT_VERSION.policy, POLICY_SYSTEM, { messageId: String(row.id), receivedAt: row.received_at, activePolicy: active.params, allowedFields: FIELDS, knownSecurities: c.knownSymbols ?? [], text }, POLICY_JSON_SCHEMA, PolicyOut);
      await resolveIncident(db, env, "policy_model_unavailable");
    } catch (e) {
      if (e instanceof ModelUnavailable) {
        // Leave as 'new': the entry gate stays closed while authenticated mail is unprocessed. Exits continue.
        await openIncident(db, env, { key: "policy_model_unavailable", severity: "warn", dependency: "gemini", message: e.message, effect: "Authenticated policy mail unprocessed; new entries paused until it is read", freezes: false, nextRetryAt: new Date(Date.now() + 60000) });
        break;
      }
      throw e;
    }
    const out = res.output;
    if (!out) { await set("review", `invalid_model_output:${res.error ?? ""}`.slice(0, 120)); continue; }
    if (out.intent === "unrelated") { await set("unrelated", out.reasonCode, { parse: out }); continue; }
    if (out.intent === "forbidden") { await set("forbidden", out.reasonCode, { parse: out }); continue; }
    if (out.intent === "ambiguous" || !out.operations.length) { await set("review", out.intent === "ambiguous" ? `ambiguous:${out.reasonCode}` : "change_without_operations", { parse: out }); continue; }
    if (!out.operations.every((op) => grounded(op.quote, text))) { await set("review", "operation_quote_not_in_text", { parse: out }); continue; }
    let next: PolicyParams;
    try { next = applyPatch(active.params, out.operations as Operation[]); }
    catch (e: any) { await set("rejected", `invariant:${String(e?.message ?? e).slice(0, 160)}`, { parse: out }); continue; }
    const sessions = (await loadSessions(db)).map((s) => ({ sessionDate: s.session_date, openUtc: s.open_utc, closeUtc: s.close_utc }));
    const receivedAt = new Date(row.received_at);
    const eff = parseWhen(out.effectiveText, receivedAt, sessions);
    const exp = parseWhen(out.expiryText, receivedAt, sessions);
    if (eff === undefined || exp === undefined) { await set("review", "timing_not_understood", { parse: out }); continue; }
    const effectiveFrom = eff ?? c.now;
    if (exp && exp <= effectiveFrom) { await set("review", "expiry_before_effective", { parse: out }); continue; }
    // A delayed older message never rolls back a newer instruction on the same fields.
    const newer = await db.query<any>("select diff from policies where env=$1 and received_at > $2", [env, receivedAt.toISOString()]);
    const touched = new Set(out.operations.map((o) => o.field));
    if (newer.some((p) => (p.diff as Operation[]).some((d) => touched.has(d.field)))) { await set("review", "out_of_order_older_than_applied_change", { parse: out }); continue; }
    const policyId = await db.tx(async (t) => {
      await t.query("select pg_advisory_xact_lock(424243)");
      const v = await one<any>(t, "select coalesce(max(version),0)+1 v from policies where env=$1", [env]);
      const p = await one<{ id: number }>(t, `insert into policies(env, version, parent_id, params, diff, source_inbox_id, received_at, effective_from, expires_at, status, corr) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
        [env, v.v, active.id || null, JSON.stringify(next), JSON.stringify(out.operations), row.id, receivedAt.toISOString(), effectiveFrom.toISOString(), exp?.toISOString() ?? null, effectiveFrom > c.now ? "scheduled" : "active", row.corr]);
      await audit(t, env, "mail", "policy_version", "policies", p!.id, { before: active.params, after: next, priorPolicyId: active.id, operations: out.operations, effectiveFrom, expiresAt: exp });
      return Number(p!.id);
    });
    await set(effectiveFrom > c.now ? "scheduled" : "applied", out.reasonCode, { parse: out, policyId });
  }
  return results;
}
