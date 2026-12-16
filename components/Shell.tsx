import Link from "next/link";
import { et, ist } from "../src/web/format.ts";

export function Shell({ active, base, asOfUtc, sessionET, audience, children }: { active: "desk" | "family" | "owner"; base: string; asOfUtc: string | null; sessionET: string | null; audience: "assessor" | "private"; children: React.ReactNode }) {
  const nav = [["desk", "Investment desk"], ["family", "Your share"], ["owner", "Portfolio overview"]] as const;
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="hdr">
        <div className="wrap hdr-in">
          <Link className="mark" href={base || "/"} aria-label="Anchorline Capital home">
            <span className="logo" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 22 22"><path d="M11 2v15M5 12a6 6 0 0 0 12 0M8 6h6" fill="none" stroke="#1A1007" strokeWidth="2.2" strokeLinecap="round" /></svg></span>
            Anchorline Capital
          </Link>
          <span className="pill">Paper portfolio</span>
          <nav className="nav" aria-label="Views">
            {nav.map(([k, label]) => <Link key={k} prefetch href={k === "desk" && base ? base : `${base}/${k}`} /* the assessor desk lives at /review itself; /review/desk only redirects */ aria-current={active === k ? "page" : undefined}>{label}</Link>)}
          </nav>
          <div className="hdr-meta">
            <span>{audience === "assessor" ? "Assessor view · read-only" : "Private view · read-only"}</span>
            <span>US session {sessionET ?? "none yet"}</span>
            <span>Reconciled {asOfUtc ? `${et(asOfUtc)} · ${ist(asOfUtc)}` : "never"}</span>
          </div>
        </div>
      </header>
      {process.env.DATA_ENV === "replay" && <div className="wrap" style={{ paddingTop: 16 }}><p className="banner warn" role="note" style={{ margin: 0 }}><strong>Fixture replay.</strong> Simulated data from an isolated database. Not pilot evidence; no broker, mail or model was contacted.</p></div>}
      <main id="main" tabIndex={-1}><div className="wrap">{children}</div></main>
      <footer className="wrap label" style={{ paddingBottom: 32 }}>Paper trading on an Alpaca paper account. No real funds. Not investment advice. Results are from a five-session pilot and do not show durable skill.</footer>
    </>
  );
}
