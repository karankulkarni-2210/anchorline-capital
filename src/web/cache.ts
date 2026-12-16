// The worker reconciles once a minute, so a short read cache changes nothing a viewer can see except speed.
// Concurrent requests share one load. Every page still shows its snapshot's own as-of time and freshness.
const TTL_MS = 10_000;
const MAX_STALE_MS = 60_000; // never serve a copy older than one worker cycle
const g = globalThis as unknown as { __alViewCache?: Map<string, { at: number; p: Promise<any> }>; __alRefreshing?: Set<string> };
const cache = (g.__alViewCache ??= new Map());
const refreshing = (g.__alRefreshing ??= new Set());

export function cached<T>(key: string, load: () => Promise<T>, now = Date.now): Promise<T> {
  const hit = cache.get(key), age = hit ? now() - hit.at : Infinity;
  if (hit && age < TTL_MS) return hit.p;
  const fresh = () => { const p = load(); p.then(() => cache.set(key, { at: now(), p }), () => {}); return p; };
  if (hit && age < MAX_STALE_MS) {
    // Serve the recent copy now and refresh in the background, so a click never waits on the database.
    if (!refreshing.has(key)) { refreshing.add(key); fresh().catch(() => {}).finally(() => refreshing.delete(key)); }
    return hit.p;
  }
  const p = load();
  cache.set(key, { at: now(), p }); // concurrent callers share this in-flight load
  p.catch(() => { if (cache.get(key)?.p === p) cache.delete(key); }); // a failed load is never served from cache
  return p;
}
