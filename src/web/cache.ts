// The worker reconciles once a minute, so a short read cache changes nothing a viewer can see except speed.
// Concurrent requests share one load. Every page still shows its snapshot's own as-of time and freshness.
const TTL_MS = 10_000;
const MAX_STALE_MS = 60_000; // a healthy page never serves a copy older than one worker cycle
type Entry = { at: number; p: Promise<any> };
const g = globalThis as unknown as { __alViewCache?: Map<string, Entry>; __alRefreshing?: Set<string>; __alLastGood?: Map<string, { at: number; v: any }> };
const cache = (g.__alViewCache ??= new Map());
const refreshing = (g.__alRefreshing ??= new Set());
const lastGood = (g.__alLastGood ??= new Map());

/** When the database cannot be reached, the last good copy is served marked `degraded` with its age, never as current. */
export function cached<T>(key: string, load: () => Promise<T>, now = Date.now): Promise<T & { degraded?: { reason: string; lastGoodUtc: string } }> {
  const hit = cache.get(key), age = hit ? now() - hit.at : Infinity;
  if (hit && age < TTL_MS) return hit.p;
  const run = () => {
    const p = load().then((v) => { lastGood.set(key, { at: now(), v }); return v; });
    return p.catch((e) => {
      const good = lastGood.get(key);
      if (!good) throw e;
      return { ...good.v, degraded: { reason: String(e?.code ?? e?.message ?? "database_unreachable").slice(0, 80), lastGoodUtc: new Date(good.at).toISOString() } };
    });
  };
  if (hit && age < MAX_STALE_MS) {
    // Serve the recent copy now and refresh in the background, so a click never waits on the database.
    if (!refreshing.has(key)) { refreshing.add(key); const p = load(); p.then((v) => { lastGood.set(key, { at: now(), v }); cache.set(key, { at: now(), p }); }, () => {}).finally(() => refreshing.delete(key)); }
    return hit.p;
  }
  const p = run();
  cache.set(key, { at: now(), p }); // concurrent callers share this in-flight load
  p.then((v: any) => { if (v?.degraded && cache.get(key)?.p === p) cache.delete(key); }, () => { if (cache.get(key)?.p === p) cache.delete(key); }); // degraded or failed loads are never cached
  return p;
}
