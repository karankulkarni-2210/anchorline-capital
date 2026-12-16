import { et } from "../src/web/format.ts";

export function Status({ freshness, warnings, frozen = [], asOfUtc }: { freshness: "fresh" | "stale" | "missing"; warnings: string[]; frozen?: any[]; asOfUtc: string | null }) {
  return (
    <>
      {frozen.length > 0 && (
        <section className="banner crit" aria-labelledby="frozen-h">
          <h2 id="frozen-h">New entries are frozen</h2>
          <p>Exits and reporting keep running. Entries resume only when every condition below is cleared.</p>
          <ul>{frozen.map((f) => <li key={f.key}><strong>{f.message ?? f.key}</strong> — {f.effect}{f.recovery ? `. To recover: ${f.recovery}` : ""}</li>)}</ul>
        </section>
      )}
      {freshness !== "fresh" && (
        <section className={`banner ${freshness === "missing" ? "info" : "warn"}`} role="status">
          <h2>{freshness === "missing" ? "No reconciled data yet" : "Data is stale"}</h2>
          <p>{freshness === "missing" ? "The worker has not yet recorded a broker snapshot. Values show as unavailable, never as zero." : `Showing the last good snapshot from ${et(asOfUtc)}. The worker retries every minute.`}</p>
        </section>
      )}
      {warnings.filter((w) => !/^No reconciled|^Last reconciled/.test(w)).map((w) => <p key={w} className="banner info" role="note">{w}</p>)}
    </>
  );
}

export function Unavailable({ what, reason }: { what: string; reason?: string }) {
  return <section className="banner warn" role="status"><h2>{what} temporarily unavailable</h2>
    <p>{reason ? `The read-only database did not answer (${reason}) after three attempts.` : "The read-only database connection is not configured."} No values are shown rather than wrong ones. Trading, exits and reports run in the separate worker and are not affected.</p>
    <p><a href="">Reload this page</a> — it usually recovers within seconds.</p></section>;
}
/** A view served from this server's last good copy because the database did not answer. */
export function Degraded({ d }: { d?: { reason: string; lastGoodUtc: string } }) {
  if (!d) return null;
  return <section className="banner warn" role="status"><h2>Showing the last good copy</h2><p>The read-only database did not answer just now ({d.reason}). Values below were loaded at {et(d.lastGoodUtc)} and are not current. <a href="">Reload</a> to try again.</p></section>;
}
