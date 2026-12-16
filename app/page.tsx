import Link from "next/link";
// Role chooser (roles only, no personal names on public pages): three people, three server-scoped views. Links open the read-only assessor views; no sign-in, no role in a query string.
const ROLES = [
  ["/review", "Trading desk", "Investment desk", "Every trade, its news evidence, risk checks, fills and daily cost."],
  ["/review/owner", "Owner", "Portfolio overview", "What happened to the $100,000, on one screen."],
  ["/review/family", "Client family", "Your share", "One family's slice of the portfolio, in plain language."],
] as const;
export default function Home() {
  return (
    <main id="main" className="wrap chooser">
      <p className="kicker">Anchorline Capital · paper portfolio</p>
      <h1>Choose a view</h1>
      <p className="lede">Simulated money at real US prices on an Alpaca paper account, 16–18 December 2026 sessions. Not investment advice.</p>
      <ul className="roles">{ROLES.map(([href, who, view, what]) => (
        <li key={href}><Link className="item role" href={href} prefetch><div className="grow"><div className="t">{who} · {view}</div><div className="d">{what}</div></div><span className="go" aria-hidden="true">→</span></Link></li>))}</ul>
      <p className="label">These are read-only assessor views of the live pilot. Private family links are signed separately and never shown here.</p>
    </main>
  );
}
