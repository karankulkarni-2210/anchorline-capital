import type { Db } from "./db/index.ts";

export interface IncidentInput { key: string; severity: "info" | "warn" | "critical"; dependency?: string; message: string; effect: string; freezes?: boolean; lastGoodAt?: Date | null; nextRetryAt?: Date | null; recovery?: string; }

/** Open (or refresh) one incident per key. Never mutates a resolved one. */
export async function openIncident(db: Db, env: string, i: IncidentInput) {
  await db.query(`insert into incidents(env,key,severity,dependency,message,effect,freezes_entries,last_good_at,next_retry_at,recovery)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    on conflict (env,key) where resolved_at is null do update set message=excluded.message, next_retry_at=excluded.next_retry_at, severity=excluded.severity, freezes_entries=incidents.freezes_entries or excluded.freezes_entries`,
    [env, i.key, i.severity, i.dependency ?? null, i.message.slice(0, 500), i.effect, !!i.freezes, i.lastGoodAt ?? null, i.nextRetryAt ?? null, i.recovery ?? null]);
}

/** Auto-resolve only dependency incidents (not hard breaches, which need explicit recovery). */
export async function resolveIncident(db: Db, env: string, key: string) {
  await db.query("update incidents set resolved_at=now() where env=$1 and key=$2 and resolved_at is null", [env, key]);
}

export async function freezeReasons(db: Db, env: string): Promise<string[]> {
  return (await db.query<{ key: string }>("select key from incidents where env=$1 and resolved_at is null and freezes_entries order by opened_at", [env])).map((r) => r.key);
}

export async function audit(db: Db, env: string, actor: string, action: string, entity: string | null, entityId: string | number | null, data: unknown, corr?: string) {
  await db.query("insert into audit(env,actor,action,entity,entity_id,corr,data) values ($1,$2,$3,$4,$5,$6,$7)", [env, actor, action, entity, entityId === null ? null : String(entityId), corr ?? null, JSON.stringify(data ?? null)]);
}

export async function beat(db: Db, component: string, ok: boolean, detail?: unknown) {
  await db.query(`insert into heartbeats(component,last_ok_at,last_attempt_at,detail) values ($1, case when $2 then now() end, now(), $3)
    on conflict (component) do update set last_attempt_at=now(), last_ok_at=coalesce(case when $2 then now() end, heartbeats.last_ok_at), detail=excluded.detail`, [component, ok, JSON.stringify(detail ?? null)]);
}
