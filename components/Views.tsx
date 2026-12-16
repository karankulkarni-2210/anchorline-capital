import { Shell } from "./Shell.tsx";
import { Status, Unavailable } from "./Status.tsx";
import { EquityChart } from "./EquityChart.tsx";
import { TradeLedger, type LedgerRow } from "./TradeLedger.tsx";
import { EvidenceDrawer } from "./EvidenceDrawer.tsx";
import { Tabs } from "./Tabs.tsx";
import { CostTable } from "./CostTable.tsx";
import { usd, signedUsd, pct, weightPct, tone, word, et, ist, qty, tinyUsd } from "../src/web/format.ts";
import { webDb } from "../src/web/db.ts";
import { deskView, familyView, ownerView } from "../src/web/views.ts";
import { evidence } from "../src/accounting/portfolio.ts";
import { ENV } from "../src/web/views.ts";
import { D } from "../src/money.ts";

type Aud = { base: string; audience: "assessor" | "private" };

const ICONS: Record<string, string> = {
  alert: "M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  layers: "M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  pie: "M21.2 15.9A10 10 0 1 1 8 2.8M22 12A10 10 0 0 0 12 2v10z",
};
export function PH({ id, icon, title, end }: { id: string; icon: keyof typeof ICONS; title: string; end?: React.ReactNode }) {
  return <div className="ph"><span className="ico" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[icon]} /></svg></span><h2 id={id}>{title}</h2>{end && <span className="end">{end}</span>}</div>;
}
function Head({ kicker, title, sub, chips = [] }: { kicker: string; title: string; sub: string; chips?: string[] }) {
  return <div className="page-head"><div className="kicker">{kicker}</div><h1>{title}</h1><p className="sub2">{sub}</p>{chips.length > 0 && <div className="rule-line">{chips.map((c) => <span key={c} className="chip accent">{c}</span>)}</div>}</div>;
}
// Date of the data shown (last reconciled snapshot), never the viewer's clock.
const asOf = (t: string | null) => t ? `Data as of ${new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} ET` : "No reconciled data yet";

function Kpi({ label, value, sub, cls = "" }: { label: string; value: string; sub?: string; cls?: string }) {
  return <div className="kpi"><div className="label">{label}</div><div className={`v ${cls}`}>{value}</div>{sub && <div className="sub">{sub}</div>}</div>;
}

export async function DeskPage({ base, audience, trade, q }: Aud & { trade: number | null; q: string }) {
  const db = webDb();
  if (!db) return <Shell active="desk" base={base} audience={audience} asOfUtc={null} sessionET={null}><Unavailable what="Investment desk" /></Shell>;
  const v = await deskView(db);
  const d = v.data, c = d.core;
  const todayCost = d.costs[0];
  const rows: LedgerRow[] = d.ledger.map((r: any) => ({
    id: Number(r.id), date: r.first_fill_session ?? "pending", symbol: r.symbol, status: r.status === "closed" ? `closed · settlement ${r.settlement}` : r.status,
    filled: `${qty(r.entry_qty)} in / ${qty(r.exit_qty)} out`, entry: D(r.entry_qty).gt(0) ? usd(D(r.entry_cost).div(r.entry_qty).toFixed(4)) : "none", exit: D(r.exit_qty).gt(0) ? usd(D(r.exit_proceeds).div(r.exit_qty).toFixed(4)) : "none",
    pnl: r.realized_pnl === null ? "open" : `${signedUsd(r.realized_pnl)} ${word(r.realized_pnl)}`, pnlTone: tone(r.realized_pnl), source: r.source_id ?? "unknown", due: r.deadline_session ?? "on first fill", title: r.title }));
  const ev = trade ? await evidence(db, trade, ENV) : null;
  const cap = c.policy.maxWeightBps / 100;
  return (
    <Shell active="desk" base={base} audience={audience} asOfUtc={v.asOfUtc} sessionET={v.sessionET}>
      <Status freshness={v.freshness} warnings={v.warnings} frozen={d.health.frozen} asOfUtc={v.asOfUtc} />
      <Head kicker={asOf(v.asOfUtc)} title="Investment desk" sub="Every trade, its catalyst and its fills."
        chips={[`Rule version #${c.policyId ?? "none"}`, `Cap ${cap.toFixed(2)}% per stock`, `Exit within ${c.policy.maxHoldingSessions} sessions`, ...(c.policy.entriesPaused ? ["Entries paused by rule"] : [])]} />
      <div className="kpis">
        <Kpi label="Equity (USD)" value={usd(c.equity)} sub={c.change === null ? "unavailable" : `${signedUsd(c.change)} (${pct(c.returnPct)}) since $100,000 start`} cls={tone(c.change)} />
        <Kpi label="Available cash (USD)" value={usd(c.cash)} sub="Broker cash; buying power is never counted" />
        <Kpi label="Largest weight vs active cap" value={c.largest ? `${weightPct(c.largest.weight)} ${c.largest.symbol}` : "No positions"} sub={`Active cap ${cap.toFixed(2)}%`} />
        <Kpi label="Today's operating cost (known)" value={todayCost ? usd(todayCost.knownSubtotal) : "unavailable"} sub={todayCost ? `${todayCost.date} ET · ${todayCost.complete ? "every item priced; free-tier items are actual $0" : `${todayCost.unknownItems.length} item(s) unknown, not counted as $0`}` : "No ledger yet"} />
      </div>
      <div className="grid sec">
        <div className="span-8"><EquityChart points={d.series} start={c.start} /></div>
        <aside className="span-4 panel" aria-labelledby="rail-h">
          <PH id="rail-h" icon="alert" title="Exceptions and next exits" />
          <div className="subhead first"><h3>Exits due</h3><span className="chip">{d.health.exits.length}</span></div>
          {d.health.exits.length ? <ul className="items">{d.health.exits.map((x: any) => (
            <li key={x.id} className="item"><span className="avatar" aria-hidden="true">{String(x.symbol).slice(0, 4)}</span>
              <div className="grow"><div className="t">{x.symbol} · {qty(x.qty)} sh</div><div className="d">Must be flat by session {x.deadline ?? "unknown"}</div></div>
              <span className="chip warn">{x.deadline ?? "unknown"}</span></li>))}</ul>
            : <p className="empty">No open positions, so nothing is due to sell.</p>}
          <div className="subhead"><h3>Open exceptions</h3><span className={`chip ${d.health.incidents.length ? "warn" : "ok"}`}>{d.health.incidents.length ? d.health.incidents.length : "All clear"}</span></div>
          {d.health.incidents.length ? <ul className="items">{d.health.incidents.slice(0, 8).map((i: any) => (
            <li key={i.id} className="item" style={{ alignItems: "flex-start" }}><span className={`chip ${i.severity}`}>{i.severity}</span>
              <div className="grow"><div className="t">{i.dependency ? `${i.dependency}: ` : ""}{i.message}</div><div className="d">{i.effect}{i.last_good_at ? ` · last good ${et(i.last_good_at)}` : ""}{i.next_retry_at ? ` · next retry ${et(i.next_retry_at)}` : ""}</div></div></li>))}</ul>
            : <p className="empty">No open exceptions. Broker, data, mail and model checks are healthy.</p>}
          <div className="subhead"><h3>Verified closes</h3><span className="label">{d.counts.verified} of 20</span></div>
          <div className="bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (d.counts.verified / 20) * 100)}%` }} /></div>
          <p className="label">{d.counts.verified} verified of {d.counts.closed} closed · {d.counts.fills} fills · {d.counts.completedOrders} completed orders.</p>
          <p className="label" style={{ margin: 0 }}>{d.counts.perSessionToTarget === null ? "No pilot sessions remain." : `${d.counts.perSessionToTarget.toFixed(1)} per remaining session would reach 20 across ${d.counts.remainingSessions} session(s). Context only: never a quota, never changes trading rules.`}</p>
        </aside>
      </div>
      <div className="sec"><TradeLedger rows={rows} initialQuery={q} selected={trade} /></div>
      <section className="sec panel" aria-labelledby="detail-h">
        <PH id="detail-h" icon="layers" title="Desk detail" />
        <Tabs tabs={[
          { id: "skipped", label: `Skipped events (${d.skipped.counts.reduce((s: number, r: any) => s + r.n, 0)})`, content: <Skipped s={d.skipped} /> },
          { id: "sources", label: "Source history", content: <Sources s={d.sources} /> },
          { id: "policy", label: `Rule changes (${Math.max(0, d.policies.policies.length - 1)})`, content: <Policies p={d.policies} base={base} /> },
          { id: "costs", label: "Costs", content: <CostTable days={d.costs} /> },
          { id: "reports", label: `Reports (${d.reports.length})`, content: <Reports r={d.reports} /> },
        ]} />
      </section>
      {ev && <EvidenceDrawer tradeId={ev.id} query={q} title={`${ev.symbol} · ${ev.status}`}><Evidence e={ev} /></EvidenceDrawer>}
      {trade && !ev && <p className="banner warn" role="alert">Trade #{trade} was not found in the pilot ledger.</p>}
    </Shell>
  );
}

function Evidence({ e }: { e: NonNullable<Awaited<ReturnType<typeof evidence>>> }) {
  const op = e.checks.operands as Record<string, string>;
  return (
    <>
      <h2>What changed</h2>
      {e.changed.url ? <p><a href={e.changed.url} target="_blank" rel="noopener noreferrer">{e.changed.title}</a></p> : <p className="empty">No linked catalyst recorded.</p>}
      {e.changed.altUrl && <p className="label">Verified alternate link: <a href={e.changed.altUrl} target="_blank" rel="noopener noreferrer">{e.changed.altUrl}</a></p>}
      <dl className="kv"><dt>Source</dt><dd>{e.changed.source ?? "unknown"}</dd><dt>Published</dt><dd>{et(e.changed.publishedAt)}</dd><dt>First seen</dt><dd>{et(e.changed.firstSeenAt)}</dd><dt>Link check</dt><dd>{e.changed.linkStatus ?? "unchecked"}{e.changed.linkCheckedAt ? ` · ${et(e.changed.linkCheckedAt)}` : ""}</dd></dl>
      {e.changed.quote && <blockquote>{e.changed.quote}</blockquote>}
      <h2>Why it mattered</h2>
      <p>{e.mattered.mechanism ?? "No mechanism recorded."}</p>
      <p className="label">Invalidation: {e.mattered.invalidation ?? "none recorded"} · category {e.mattered.category ?? "unknown"}</p>
      <h2>Checks at entry</h2>
      <dl className="kv">
        <dt>Decided</dt><dd>{et(e.checks.decidedAt)} · rule v{e.checks.policyVersion ?? "?"}</dd>
        <dt>Score</dt><dd>base {e.checks.baseScore ?? "?"} × weight {e.checks.sourceWeight ?? "?"} = {e.checks.adjustedScore ?? "?"} (needs 75) · frozen-weight shadow {e.checks.shadowScore ?? "?"} → {e.checks.shadowVerdict ?? "?"}</dd>
        <dt>Spread / liquidity</dt><dd>{e.checks.spreadBps ?? "?"} bps (max 35) · 20-session median ${e.checks.medianDv ? Math.round(Number(e.checks.medianDv)).toLocaleString("en-US") : "?"} (min $20m)</dd>
        <dt>Risk arithmetic</dt><dd>k = {op.k ?? "?"}, target = {op.target ?? "?"}, E = {usd(op.E)}, C = {usd(op.C)}, R = {usd(op.R)}, B = {usd(op.B)}, F = {usd(op.F)}, V = {usd(op.V)} → H = min(target×E − V, C − R − B − F) = {usd(op.H)}; qty = floor(H / limit {usd(op.buyLimit)}) = {op.qty ?? "?"}</dd>
      </dl>
      <h2>Broker fills</h2>
      <p className="label">Exit deadline: session {e.fills.deadline ?? "set on first fill"} (liquidation starts 60 min before close).</p>
      {e.fills.orders.map((o: any) => <p key={o.client_order_id} style={{ fontSize: 14 }}><strong>{o.side} {qty(o.qty)} {o.type}{o.limit_price ? ` @ ${usd(o.limit_price)}` : ""}</strong> · {o.status} · {o.reason}<br /><span className="label">client {o.client_order_id} · broker {o.broker_order_id ?? "none"} · submitted {et(o.submitted_at)}</span></p>)}
      {e.fills.fills.length ? <table className="tbl"><thead><tr><th scope="col">Execution</th><th scope="col" className="num">Qty @ price</th><th scope="col">Time</th></tr></thead><tbody>{e.fills.fills.map((f: any) => <tr key={f.execution_id}><td>{f.side} · {f.execution_id}</td><td className="num">{qty(f.qty)} @ {usd(f.price)}</td><td>{et(f.filled_at)}</td></tr>)}</tbody></table> : <p className="empty">No fills yet.</p>}
      <h2>What we learned</h2>
      <p>Realized: <span className={tone(e.learned.realized)}>{e.learned.realized === null ? "open" : `${signedUsd(e.learned.realized)} ${word(e.learned.realized)}`}</span>{e.learned.exitReason ? ` · exit: ${e.learned.exitReason}` : ""}{e.learned.forced ? " (forced exit: confounder)" : ""} · settlement {e.settlement}</p>
      {e.learned.update ? <p>Source weight {e.learned.update.prior_weight} → {e.learned.update.new_weight} after {e.learned.update.wins} wins / {e.learned.update.losses} losses. Applies only to later decisions. Association, not proof of cause.</p> : <p className="empty">No source update yet (only reconciled flat cycles update weights).</p>}
    </>
  );
}

function Skipped({ s }: { s: any }) {
  return (<div>
    <p className="label">{s.eventsSeen} stories and filings seen. Every skip and veto is kept with its reason.</p>
    <table className="tbl rows"><thead><tr><th scope="col">Reason</th><th scope="col">Outcome</th><th scope="col" className="num">Count</th></tr></thead><tbody>{s.counts.map((r: any) => <tr key={r.verdict + r.reason_code}><td data-label="Reason">{r.reason_code.replace(/_/g, " ")}</td><td data-label="Outcome">{r.verdict}</td><td data-label="Count" className="num">{r.n}</td></tr>)}</tbody></table>
    <h3 className="sec">Latest 60</h3>
    <table className="tbl rows"><thead><tr><th scope="col">Time</th><th scope="col">Symbol</th><th scope="col">Reason</th><th scope="col">Headline</th></tr></thead><tbody>{s.recent.map((r: any) => <tr key={r.id}><td data-label="Time">{et(r.decided_at)}</td><td data-label="Symbol">{r.symbol ?? "none"}</td><td data-label="Reason">{r.reason_code.replace(/_/g, " ")}</td><td data-label="Headline">{r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a> : r.title}</td></tr>)}</tbody></table>
  </div>);
}
function Sources({ s }: { s: any }) {
  return (<div>
    <table className="tbl rows"><thead><tr><th scope="col">Source</th><th scope="col">Kind</th><th scope="col" className="num">Weight</th><th scope="col" className="num">Wins / losses / ties</th></tr></thead><tbody>{s.sources.map((r: any) => <tr key={r.id}><td data-label="Source">{r.label}</td><td data-label="Kind">{r.kind}</td><td data-label="Weight" className="num">{Number(r.weight).toFixed(4)}</td><td data-label="W/L/T" className="num">{r.wins} / {r.losses} / {r.ties}</td></tr>)}</tbody></table>
    <p className="label sec">Weight = clamp(0.65, 1.15, 2×(W+3)/(W+L+6)). It never loosens risk limits.</p>
    {s.updates.length ? <table className="tbl rows"><thead><tr><th scope="col">When</th><th scope="col">Trade</th><th scope="col">Outcome</th><th scope="col" className="num">Before → after</th></tr></thead><tbody>{s.updates.map((u: any) => <tr key={u.id}><td data-label="When">{et(u.effective_at)}</td><td data-label="Trade">{u.symbol}{u.confounded ? " (forced exit)" : ""}</td><td data-label="Outcome">{u.outcome}</td><td data-label="Weight" className="num">{u.prior_weight} → {u.new_weight}</td></tr>)}</tbody></table> : <p className="empty">No completed trade has updated a source weight yet.</p>}
  </div>);
}
function Policies({ p, base }: { p: any; base: string }) {
  const inbox = Object.fromEntries(p.inbox.map((r: any) => [r.status, r.n]));
  return (<div>
    <p className="label">Mailbox outcomes: {["applied", "scheduled", "review", "rejected", "forbidden", "quarantined", "unrelated"].map((k) => `${inbox[k] ?? 0} ${k}`).join(" · ")}. Mail bodies are never shown.</p>
    <table className="tbl rows"><thead><tr><th scope="col">Version</th><th scope="col">Change</th><th scope="col">Effective</th><th scope="col">First affected decision</th></tr></thead>
      <tbody>{p.policies.map((r: any) => <tr key={r.id}><td data-label="Version">v{r.version} (#{r.id}){r.parentId ? ` ← #${r.parentId}` : " · base"}</td>
        <td data-label="Change">{r.diff.length ? r.diff.map((o: any) => `${o.field} ${o.operator} ${JSON.stringify(o.value)}${o.unit === "percent" ? "%" : ""} (“${o.quote}”)`).join("; ") : "Committee mandate defaults"}</td>
        <td data-label="Effective">{et(r.effectiveFrom)}{r.expiresAt ? ` until ${et(r.expiresAt)}` : ""}</td>
        <td data-label="First affected">{r.version === 1 ? "n/a" : r.comparison ? <>decision #{r.comparison.decisionId} {r.comparison.symbol}: {r.comparison.oldQty} sh under the old rule vs {r.comparison.newQty} sh under the new rule, same snapshot</> : "No decision has differed yet."}</td></tr>)}</tbody></table>
  </div>);
}
function Reports({ r }: { r: any[] }) {
  if (!r.length) return <p className="empty">No reports frozen yet. One is sent per US session, 45 minutes before the open.</p>;
  return <table className="tbl rows"><thead><tr><th scope="col">Session</th><th scope="col">Status</th><th scope="col">Subject</th><th scope="col">Delivery</th></tr></thead><tbody>{r.map((x) => <tr key={x.session_date}><td data-label="Session">{x.session_date}</td><td data-label="Status">{x.status_label}</td><td data-label="Subject">{x.subject}</td><td data-label="Delivery">{x.send_status ?? "not queued"}{x.accepted_at ? ` · accepted ${et(x.accepted_at)}` : ""} · {x.attempts ?? 0} attempt(s)</td></tr>)}</tbody></table>;
}

export async function FamilyPage({ base, audience }: Aud) {
  const db = webDb();
  if (!db) return <Shell active="family" base={base} audience={audience} asOfUtc={null} sessionET={null}><Unavailable what="Your share" /></Shell>;
  const v = await familyView(db), s = v.data.share;
  return (
    <Shell active="family" base={base} audience={audience} asOfUtc={v.asOfUtc} sessionET={v.sessionET}>
      <Status freshness={v.freshness} warnings={v.warnings} asOfUtc={v.asOfUtc} />
      <Head kicker={asOf(v.asOfUtc)} title="Your share" sub="One representative family of 14." />
      {s.illustrative && <section className="banner info" role="note"><h2>Illustrative allocation</h2><p>No family weight is configured, so this shows an equal 1/14 slice of the actual portfolio totals. It illustrates the arithmetic. It does not state your actual ownership.</p></section>}
      <div className="kpis">
        <Kpi label="Starting value (USD)" value={usd(s.start)} sub={`${(Number(s.weight) * 100).toFixed(2)}% of $100,000`} />
        <Kpi label="Current value (USD)" value={usd(s.current)} cls={tone(s.change)} sub={s.change === null ? "unavailable" : `${signedUsd(s.change)} (${pct(s.returnPct)})`} />
        <Kpi label="Your share of cash (USD)" value={usd(s.cash)} sub="Broker cash × your weight" />
        <Kpi label="Your share invested (USD)" value={usd(s.invested)} sub={v.data.core.exposure.length ? "In stocks now" : "No stocks held: all cash"} />
      </div>
      <section className="sec panel" aria-labelledby="drv-h">
        <PH id="drv-h" icon="pie" title="What drove the change" />
        {v.data.core.exposure.length ? <ul className="items">{v.data.core.exposure.map((e: any) => <li key={e.symbol} className="item"><span className="avatar" aria-hidden="true">{String(e.symbol).slice(0, 4)}</span><div className="grow"><div className="t">{e.symbol}</div><div className="d">{weightPct(e.weight)} of the whole portfolio</div></div></li>)}</ul> : <p className="empty">The portfolio holds no stocks right now, so its value is cash.</p>}
        <p className="label" style={{ marginTop: 12 }}>Each holding is capped at 10% of the portfolio and sold within three trading days. Paper trading only; no real money is invested.</p>
      </section>
    </Shell>
  );
}

export async function OwnerPage({ base, audience }: Aud) {
  const db = webDb();
  if (!db) return <Shell active="owner" base={base} audience={audience} asOfUtc={null} sessionET={null}><Unavailable what="Portfolio overview" /></Shell>;
  const v = await ownerView(db), c = v.data.core, m = v.data.mainContributor;
  return (
    <Shell active="owner" base={base} audience={audience} asOfUtc={v.asOfUtc} sessionET={v.sessionET}>
      <Status freshness={v.freshness} warnings={v.warnings} asOfUtc={v.asOfUtc} />
      <Head kicker={asOf(v.asOfUtc)} title="Portfolio overview" sub="Same snapshot as the investment desk." />
      <div className="kpis">
        <Kpi label="Current value (USD)" value={usd(c.equity)} cls={tone(c.change)} sub={c.change === null ? "unavailable" : `${signedUsd(c.change)} (${pct(c.returnPct)}) since start`} />
        <Kpi label="Peak-to-trough drawdown" value={c.drawdownPct === null ? "unavailable" : `${c.drawdownPct}%`} />
        <Kpi label="Cash (USD)" value={usd(c.cash)} />
        <Kpi label="Largest exposure" value={c.largest ? `${c.largest.symbol} ${weightPct(c.largest.weight)}` : "None"} sub="Committee ceiling 10%" />
      </div>
      <div className="grid sec">
        <div className="span-8"><EquityChart points={v.data.series} start={c.start} title="Equity versus starting cash" /></div>
        <section className="span-4 panel" aria-labelledby="why-h">
          <PH id="why-h" icon="user" title="Main contributor and risk" />
          <ul className="items">
            <li className="item"><span className="avatar" aria-hidden="true">{m ? String(m.symbol).slice(0, 4) : "—"}</span><div className="grow"><div className="t">Main contributor</div><div className="d">{m ? `${m.symbol}: ${signedUsd(m.pnl)} ${word(m.pnl)}` : "No trade has contributed a gain or loss yet."}</div></div></li>
            <li className="item"><span className="avatar" aria-hidden="true">{c.largest ? String(c.largest.symbol).slice(0, 4) : "$"}</span><div className="grow"><div className="t">Largest open risk</div><div className="d">{c.largest ? `${c.largest.symbol} at ${weightPct(c.largest.weight)} of the portfolio, inside the 10% ceiling` : "None: the portfolio is in cash."}</div></div></li>
          </ul>
          <p className="label" style={{ marginTop: 12 }}>Realized {signedUsd(c.realized)} · unrealized {signedUsd(c.unrealized)}. Figures from reconciled paper fills; no attribution beyond them.</p>
        </section>
      </div>
    </Shell>
  );
}
export { tinyUsd, ist };
