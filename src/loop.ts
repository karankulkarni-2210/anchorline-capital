/** Runs fn every `everyMs`, never overlapping itself: a slow tick delays the next one instead of stacking.
 *  Errors are reported and the loop keeps going (exits must keep being retried). Resolves once stopped and idle. */
export function every(everyMs: number, fn: () => Promise<unknown>, onError: (e: unknown) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      if (signal.aborted) return resolve();
      const started = Date.now();
      try { await fn(); } catch (e) { onError(e); }
      if (signal.aborted) return resolve();
      timer = setTimeout(run, Math.max(0, everyMs - (Date.now() - started)));
    };
    signal.addEventListener("abort", () => { if (timer) { clearTimeout(timer); timer = undefined; resolve(); } }, { once: true });
    void run();
  });
}
