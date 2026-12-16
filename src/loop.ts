/** Runs fn every `everyMs`, never overlapping itself: a slow tick delays the next one instead of stacking.
 *  Errors are reported and the loop keeps going (exits must keep being retried). Resolves once stopped and idle. */
/** stuck: if one tick runs longer than maxRunMs, onStuck fires once for that tick (16 Dec: DB writes hung ~1 h per tick
 *  and the 08:45 ET report waited until 10:59 ET). The caller restarts the process; leases and idempotent keys make that safe. */
export function every(everyMs: number, fn: () => Promise<unknown>, onError: (e: unknown) => void, signal: AbortSignal, stuck?: { maxRunMs: number; onStuck: (ms: number) => void }): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      timer = undefined; // a fired timer must not let abort resolve mid-tick (16 Dec: Ctrl-C closed the DB under a running tick)
      if (signal.aborted) return resolve();
      const started = Date.now();
      const guard = stuck ? setTimeout(() => stuck.onStuck(Date.now() - started), stuck.maxRunMs) : undefined;
      try { await fn(); } catch (e) { onError(e); } finally { if (guard) clearTimeout(guard); }
      if (signal.aborted) return resolve();
      timer = setTimeout(run, Math.max(0, everyMs - (Date.now() - started)));
    };
    signal.addEventListener("abort", () => { if (timer) { clearTimeout(timer); timer = undefined; resolve(); } }, { once: true });
    void run();
  });
}
