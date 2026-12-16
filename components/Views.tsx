import Link from "next/link";
import { Shell } from "./Shell.tsx";
import { Status, Unavailable, Degraded } from "./Status.tsx";
import VALIDATION from "../src/web/validation.json";
import { sourceWeight } from "../src/learning/update.ts";
import { score } from "../src/strategy/score.ts";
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
import { STATE_LABEL } from "../src/accounting/funnel.ts";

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
  const v = await deskView(db).catch((e: any) => ({ failed: String(e?.code ?? e?.message ?? "error").slice(0, 60) }) as any);
  if (v.failed) return <Shell active="desk" base={base} audience={audience} asOfUtc={null} sessionET={null}><Unavailable what="Investment desk" reason={v.failed} /></Shell>;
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
      <Degraded d={v.degraded} /><Status freshness={v.freshness} warnings={v.warnings} frozen={d.health.frozen} asOfUtc={v.asOfUtc} />
      <Head kicker={asOf(v.asOfUtc)} title="Investment desk" sub="The trading desk's view: every trade, its catalyst and its fills."
        chips={[`Rule version #${c.policyId ?? "none"}`, `Cap ${cap.toFixed(2)}% per stock`, `Exit within ${c.policy.maxHoldingSessions} sessions`, ...(c.policy.entriesPaused ? ["Entries paused by rule"] : [])]} />
      <div className="kpis">
        <Kpi label="Equity (USD)" value={usd(c.equity)} sub={c.change === null ? "unavailable" : `${signedUsd(c.change)} (${pct(c.returnPct)}) since $100,000 start`} cls={tone(c.change)} />
        <Kpi label="Available cash (USD)" value={usd(c.cash)} sub="Broker cash; buying power is never counted" />
        <Kpi label="Largest weight vs active cap" value={c.largest ? `${weightPct(c.largest.weight)} ${c.largest.symbol}` : "No positions"} sub={`Active cap ${cap.toFixed(2)}%`} />
        <Kpi label="Today's operating cost (known)" value={todayCost ? usd(todayCost.knownSubtotal) : "unavailable"} sub={todayCost ? `${todayCost.date} ET · ${todayCost.complete ? "every item priced; free-tier items are actual $0" : `${todayCost.unknownItems.length} item(s) unknown, not counted as $0`}` : "No ledger yet"} />
      </div>
      <div className="grid sec">
        <div className="span-8"><EquityChart points={d.series} start={c.start} extras={d.marks} /></div>
        <aside className="span-4 panel" aria-labelledby="rail-h">
          <PH id="rail-h" icon="alert" title="Exceptions and next exits" />
          <div className="subhead first"><h3>Exits due</h3><span className="chip">{d.health.exits.length}</span></div>
          {d.health.exits.length ? <ul className="items">{d.health.exits.map((x: any) => (
            <li key={x.id}><Link className="item" href={`${base}?trade=${x.id}`} scroll={false} aria-label={`Open evidence for ${x.symbol}, sell by session ${x.deadline ?? "unknown"}`}><span className="avatar" aria-hidden="true">{String(x.symbol).slice(0, 4)}</span>
              <div className="grow"><div className="t">{x.symbol} · {qty(x.qty)} sh</div><div className="d">Must be flat by session {x.deadline ?? "unknown"}</div></div>
              <span className="chip warn">{x.deadline ?? "unknown"}</span><span className="go" aria-hidden="true">→</span></Link></li>))}</ul>
            : <p className="empty">No open positions, so nothing is due to sell.</p>}
          <div className="subhead"><h3>Open exceptions</h3><span className={`chip ${d.health.incidents.length ? "warn" : "ok"}`}>{d.health.incidents.length ? d.health.incidents.length : "0 open"}</span></div>
          {d.health.incidents.length ? <ul className="items">{d.health.incidents.slice(0, 8).map((i: any) => (
            <li key={i.id} className="item" style={{ alignItems: "flex-start" }}><span className={`chip ${i.severity}`}>{i.severity}</span>
              <div className="grow"><div className="t">{i.dependency ? `${i.dependency}: ` : ""}{i.message}</div><div className="d">{i.effect}{i.last_good_at ? ` · last good ${et(i.last_good_at)}` : ""}{i.next_retry_at ? ` · next retry ${et(i.next_retry_at)}` : ""}</div></div></li>))}</ul>
            : <p className="empty">No incident is open right now. Current health only: missed or late reports stay listed under Report health.</p>}
          <ReportHealth last={d.reports[0]} next={d.pipe.nextReport} />
          <div className="subhead"><h3>System status</h3><span className={`chip ${d.health.beats.some((b: any) => b.age === null || Number(b.age) > 600) ? "warn" : "ok"}`}>{d.health.beats.length} checks</span></div>
          <ul className="beats">{d.health.beats.map((b: any) => { const late = b.age === null || Number(b.age) > 600; return (
            <li key={b.component}><span className={`dot ${late ? "warn" : "ok"}`} aria-hidden="true" /><span className="grow">{BEAT[b.component] ?? b.component}</span><span className="label">{b.last_ok_at ? `${late ? "late · " : ""}${ago(Number(b.age))}` : "never succeeded"}</span></li>); })}</ul>
          <div className="subhead"><h3>Verified closes</h3><span className="label">{d.counts.verified} of 20</span></div>
          <div className="bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (d.counts.verified / 20) * 100)}%` }} /></div>
          <p className="label">{d.counts.verified} verified of {d.counts.closed} closed · {d.counts.fills} fills · {d.counts.completedOrders} completed orders.</p>
          <p className="label" style={{ margin: 0 }}>{d.counts.perSessionToTarget === null ? "No pilot sessions remain." : `${d.counts.perSessionToTarget.toFixed(1)} per remaining session would reach 20 across ${d.counts.remainingSessions} session(s). Context only: never a quota, never changes trading rules.`}</p>
        </aside>
      </div>
      <Positions exposure={c.exposure} cap={cap} exits={d.health.exits} />
      <AiDecisions a={d.ai} seen={d.skipped.eventsSeen} />
      <Funnel p={d.pipe} />
      <Validation d={{ ...d, asOfUtc: v.asOfUtc }} />
      <div className="sec"><TradeLedger rows={rows} initialQuery={q} selected={trade} pipeline={{ seen: d.skipped.eventsSeen, entered: d.skipped.entered, fills: d.counts.fills, verified: d.counts.verified, closed: d.counts.closed }} /></div>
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
    {s.updates.length ? <table className="tbl rows"><thead><tr><th scope="col">When</th><th scope="col">Trade</th><th scope="col">Outcome</th><th scope="col" className="num">Before → after</th></tr></thead><tbody>{s.updates.map((u: any) => <tr key={u.id}><td data-label="When">{et(u.effective_at)}</td><td data-label="Trade">{u.symbol}{u.confounded ? " (forced exit)" : ""}</td><td data-label="Outcome">{u.outcome}</td><td data-label="Weight" className="num">{u.prior_weight} → {u.new_weight}</td></tr>)}</tbody></table> : <p className="empty">Learning ready — awaiting the first completed trade. Each closed, reconciled trade updates its source weight exactly once (tested).</p>}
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
  const v = await familyView(db).catch((e: any) => ({ failed: String(e?.code ?? e?.message ?? "error").slice(0, 60) }) as any);
  if (v.failed) return <Shell active="family" base={base} audience={audience} asOfUtc={null} sessionET={null}><Unavailable what="Your share" reason={v.failed} /></Shell>;
  const s = v.data.share;
  return (
    <Shell active="family" base={base} audience={audience} asOfUtc={v.asOfUtc} sessionET={v.sessionET}>
      <Degraded d={v.degraded} /><Status freshness={v.freshness} warnings={v.warnings} asOfUtc={v.asOfUtc} />
      <Head kicker={asOf(v.asOfUtc)} title="Your share" sub="A client family's view: one representative family of 14." />
      {s.illustrative && <section className="banner info" role="note"><h2>Illustrative allocation</h2><p>No family weight is configured, so this shows an equal 1/14 slice of the actual portfolio totals. It illustrates the arithmetic. It does not state your actual ownership.</p></section>}
      <div className="kpis">
        <Kpi label="Starting value (USD)" value={usd(s.start)} sub={`${(Number(s.weight) * 100).toFixed(2)}% of $100,000`} />
        <Kpi label="Current value (USD)" value={usd(s.current)} cls={tone(s.change)} sub={s.change === null ? "unavailable" : `${signedUsd(s.change)} (${pct(s.returnPct)})`} />
        <Kpi label="Your share of cash (USD)" value={usd(s.cash)} sub="Broker cash × your weight" />
        <Kpi label="Your share invested (USD)" value={usd(s.invested)} sub={v.data.core.exposure.length ? "In stocks now" : "No stocks held: all cash"} />
      </div>
      <section className="sec panel" aria-labelledby="drv-h">
        <PH id="drv-h" icon="pie" title="What drove the change" />
        <Drivers core={v.data.core} share={s} />
      </section>
    </Shell>
  );
}

const PALETTE = ["#F2994A", "#6EDB9A", "#7FB6FF", "#F5B754", "#FF8F85", "#C9A27E"];
/** Family drivers, from the same snapshot: where the money sits, what moved it, and the limits around it. */
function Drivers({ core, share }: { core: any; share: any }) {
  const w = D(share.weight);
  const equity = core.equity === null ? null : D(core.equity);
  const parts = equity && equity.gt(0)
    ? [...core.exposure.map((e: any, i: number) => ({ label: e.symbol, pct: D(e.weight ?? 0).mul(100), color: PALETTE[i % PALETTE.length] })),
       { label: "Cash", pct: D(core.cash ?? 0).div(equity).mul(100), color: "#5A524A" }]
    : [];
  const realized = D(core.realized).mul(w), unrealized = D(core.unrealized).mul(w);
  const change = share.change === null ? null : D(share.change);
  const other = change === null ? null : change.sub(realized).sub(unrealized);
  const capPct = core.capBps / 100, largest = core.largestWeight === null ? 0 : Number(core.largestWeight) * 100;
  const row = (label: string, detail: string, v: ReturnType<typeof D> | null) => (
    <li className="item"><div className="grow"><div className="t">{label}</div><div className="d">{detail}</div></div><span className={`num ${v === null ? "" : tone(v.toFixed(2))}`} style={{ fontWeight: 600 }}>{v === null ? "unavailable" : signedUsd(v.toFixed(2))}</span></li>);
  return (
    <div className="drivers">
      <div>
        <h3>Where the money sits</h3>
        {parts.length ? <>
          <div className="alloc" role="img" aria-label={parts.map((p) => `${p.label} ${p.pct.toFixed(1)}%`).join(", ")}>{parts.map((p) => <span key={p.label} style={{ width: `${p.pct.toFixed(3)}%`, background: p.color }} />)}</div>
          <div className="legend-row">{parts.map((p) => <span key={p.label}><i style={{ background: p.color }} />{p.label} {p.pct.toFixed(1)}%</span>)}</div>
          <p className="label" style={{ marginTop: 12 }}>{core.exposure.length ? `${core.exposure.length} stock(s) held; the rest is cash.` : "All cash today: the strategy has not found news that passes every check yet."}</p>
        </> : <p className="empty">No reconciled snapshot yet.</p>}
      </div>
      <div>
        <h3>What moved your share</h3>
        <ul className="items">
          {row("Closed trades", `${core.closedCount} trade(s) sold, × your ${(Number(share.weight) * 100).toFixed(2)}% share`, realized)}
          {row("Open positions", core.exposure.length ? "Price moves on stocks still held" : "Nothing held, so no open gain or loss", unrealized)}
          {other !== null && !other.abs().lt("0.01") && row("Other", "Fees and rounding between broker totals", other)}
          {row("Total change", "Since the $100,000 start", change)}
        </ul>
      </div>
      <div>
        <h3>Limits that protect it</h3>
        <div className="meter">
          <div className="legend-row" style={{ justifyContent: "space-between" }}><span>Largest single stock</span><span>{largest.toFixed(2)}% of {capPct.toFixed(0)}% cap</span></div>
          <div className="track" style={{ marginTop: 8 }} role="img" aria-label={`Largest single stock ${largest.toFixed(2)} percent of a ${capPct} percent cap`}>
            <span className="fill" style={{ width: `${Math.min(100, (largest / 12) * 100).toFixed(2)}%` /* track spans 0–12% so the cap line is visible */ }} />
            <span className="cap" style={{ left: `${((capPct / 12) * 100).toFixed(2)}%` }} />
          </div>
        </div>
        <ul className="items" style={{ marginTop: 16 }}>
          <li className="item"><span className="chip accent">≤ {core.maxHoldingSessions}</span><div className="grow"><div className="t">Trading days per holding</div><div className="d">Every stock is sold within {core.maxHoldingSessions} sessions</div></div></li>
          <li className="item"><span className="chip ok">Paper</span><div className="grow"><div className="t">No real money</div><div className="d">A practice account at the broker; no live trading</div></div></li>
        </ul>
      </div>
    </div>
  );
}

export async function OwnerPage({ base, audience }: Aud) {
  const db = webDb();
  if (!db) return <Shell active="owner" base={base} audience={audience} asOfUtc={null} sessionET={null}><Unavailable what="Portfolio overview" /></Shell>;
  const v = await ownerView(db).catch((e: any) => ({ failed: String(e?.code ?? e?.message ?? "error").slice(0, 60) }) as any);
  if (v.failed) return <Shell active="owner" base={base} audience={audience} asOfUtc={null} sessionET={null}><Unavailable what="Portfolio overview" reason={v.failed} /></Shell>;
  const c = v.data.core, m = v.data.mainContributor;
  return (
    <Shell active="owner" base={base} audience={audience} asOfUtc={v.asOfUtc} sessionET={v.sessionET}>
      <Degraded d={v.degraded} /><Status freshness={v.freshness} warnings={v.warnings} asOfUtc={v.asOfUtc} />
      <Head kicker={asOf(v.asOfUtc)} title="Portfolio overview" sub="The owner's view: same snapshot as the investment desk." />
      <p className="lede">{ownerSummary(c)}</p>
      <div className="kpis">
        <Kpi label="Current value (USD)" value={usd(c.equity)} cls={tone(c.change)} sub={c.change === null ? "unavailable" : `${signedUsd(c.change)} (${pct(c.returnPct)}) since start`} />
        <Kpi label="Peak-to-trough drawdown" value={c.drawdownPct === null ? "unavailable" : `${c.drawdownPct}%`} />
        <Kpi label="Cash (USD)" value={usd(c.cash)} />
        <Kpi label="Largest exposure" value={c.largest ? `${c.largest.symbol} ${weightPct(c.largest.weight)}` : "None"} sub="Committee ceiling 10%" />
      </div>
      <div className="grid sec">
        <div className="span-8"><EquityChart points={v.data.series} start={c.start} title="Equity versus starting cash" extras={v.data.marks} /></div>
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
const BEAT: Record<string, string> = { broker_sync: "Broker sync", mail_poll: "Mailbox check", news_feed: "News feed", sec_feed: "SEC filings", model: "AI model", reports: "Daily report", outbox: "Mail outbox", calendar: "Market calendar", worker_fast: "Worker main loop", worker_news: "Worker news loop" };
function ago(s: number) { return s < 90 ? `${Math.round(s)} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${(s / 3600).toFixed(1)} h ago`; }
const REASON: Record<string, string> = { score_below_75: "Score below the 75 entry bar", quote_not_in_source: "Quote not found in the source", not_material_event: "Not a material event", contract_threshold_unverified: "Contract size unverified", invalid_model_output: "Model answer failed validation", entered: "Passed every check: order placed", volume_history_insufficient: "Too little trading history", median_dollar_volume_below_20m: "Too thinly traded", spread_over_35bps: "Bid-ask spread too wide", price_below_5: "Price below $5", stale_quote: "Quote too old", no_two_sided_quote: "No two-sided quote", max_positions: "Position limit reached" };
const reason = (r: string) => REASON[r] ?? (r.startsWith("model:") ? `Model: ${r.slice(6).replace(/_/g, " ")}` : r.startsWith("direction_") ? `Direction ${r.slice(10)}, not positive` : r.startsWith("link_") || r.startsWith("evidence_") ? "Original document not verified" : r.replace(/_/g, " "));

/** Historical compliance, separate from current health: a healthy heartbeat never hides a late report. */
function ReportHealth({ last, next }: { last: any; next: any }) {
  const late = last && (last.late || last.subject?.includes("(late)"));
  return (<>
    <div className="subhead"><h3>Report health</h3>{last && <span className={`chip ${!last.accepted_at ? "warn" : late ? "warn" : "ok"}`}>{!last.accepted_at ? (last.send_status ?? "not sent") : late ? "Last one late" : "On time"}</span>}</div>
    {last ? <p className="label" style={{ margin: "0 0 4px" }}>Session {last.session_date}: due {last.due_at ? et(last.due_at) : "unknown"}, {last.accepted_at ? `accepted by Gmail SMTP ${et(last.accepted_at)}` : `not yet accepted (${last.send_status ?? "not queued"})`} · {last.attempts ?? 0} attempt(s).</p>
      : <p className="label" style={{ margin: "0 0 4px" }}>No report sent yet.</p>}
    <p className="label" style={{ margin: "0 0 12px" }}>{next ? `Next report: session ${next.session_date}, scheduled ${et(next.send_at)} (${ist(next.send_at)}), 45 min before the open; watchdog alarm at open −20 min.` : "No further pilot session needs a report."}</p>
  </>);
}

/** Simulated validation, kept apart from pilot evidence: nothing here is a trade, fill or pilot record. */
function Validation({ d }: { d: any }) {
  const candidate = { materialEvent: true, primary: false, accountableReporting: true, ageHours: 2, corroborated: true };
  const steps: [string, number, number][] = [["Start", 0, 0], ["After a loss", 0, 1], ["After a second loss", 0, 2], ["After a win", 1, 2]];
  const e = VALIDATION.e2e, g = VALIDATION.golden;
  return (
    <section className="sec panel" aria-labelledby="val-h">
      <PH id="val-h" icon="layers" title="Execution & learning validation" />
      <h3 className="label">Production evidence (real paper account)</h3>
      <div className="scroll-x"><table className="tbl rows"><tbody>
        {([["Eligible candidates (entered)", d.skipped.entered], ["Paper fills", d.counts.fills], ["Completed orders", d.counts.completedOrders], ["Verified completed trades", `${d.counts.verified} of ${d.counts.closed} closed`], ["Learning updates from real outcomes", d.counts.verified ? "see Source history" : "0: no closed trade yet"], ["Last reconciliation", d.asOfUtc ? et(d.asOfUtc) : "unavailable"]] as [string, any][]).map(([k, v]) => (
          <tr key={k}><td data-label="Item">{k}</td><td data-label="Value" className="num">{String(v)}</td></tr>))}
      </tbody></table></div>
      <h3 className="label" style={{ marginTop: 12 }}>Can the rules produce an entry? (production scoring code, tested {et(VALIDATION.reachability.testedUtc)})</h3>
      <ul className="label" style={{ margin: "0 0 12px" }}>{VALIDATION.reachability.lines.map((x: string) => <li key={x}>{x}</li>)}</ul>
      <p className="banner warn" role="note" style={{ margin: "0 0 12px" }}><strong>SIMULATED VALIDATION — NO BROKER ORDERS PLACED.</strong> Isolated runs on a separate in-memory database with a fake broker and fake mail. None of these numbers are pilot trades, and none are counted in equity, the ledger or the 20-trade total.</p>
      <h3 className="label">How one news source's weight learns (production formula, base-90 story)</h3>
      <div className="scroll-x"><table className="tbl rows"><thead><tr><th scope="col">Step</th><th scope="col" className="num">Source weight</th><th scope="col" className="num">Score (needs 75)</th><th scope="col">Decision</th></tr></thead>
        <tbody>{steps.map(([label, w, l]) => { const wt = sourceWeight(w, l), s = score({ ...candidate, sourceWeight: wt }); return (
          <tr key={label}><td data-label="Step">{label}</td><td data-label="Source weight" className="num">{wt.toFixed(4)}</td><td data-label="Score" className="num">{s.adjusted.toFixed(1)}</td><td data-label="Decision">{s.verdict === "enter" ? "Would enter" : "Would skip"}</td></tr>); })}</tbody></table></div>
      <h3 className="label" style={{ marginTop: 16 }}>End-to-end run: {e.passed} of {e.total} stages passed · real model {e.model} · {et(e.finishedUtc)}</h3>
      <details><summary className="label">Show all {e.total} stages</summary>
        <ol className="label" style={{ columns: "18rem", margin: "8px 0 0" }}>{e.stages.map((x: any) => <li key={x.n}>{x.pass ? "Passed" : "FAILED"}: {x.name}</li>)}</ol></details>
      <p className="label" style={{ marginTop: 12 }}>Labelled language test: {g.coreCorrect} of {g.core} cases correct, {g.adversarialCorrect} of {g.adversarial} attack cases handled safely, {g.unsafe} unsafe approvals · {g.model} · {et(g.finishedUtc)}.</p>
    </section>
  );
}

/** Every stored story in exactly one state. Units: stories; the residual must be zero. */
function Funnel({ p }: { p: any }) {
  const wait = p.states.find((x: any) => x.state === "awaiting_decision");
  return (
    <section className="sec panel" aria-labelledby="fun-h">
      <PH id="fun-h" icon="layers" title="News processing funnel" end={<span className="label">{p.events} stories stored · {p.fresh} under 24 h old · unexplained {p.residual}</span>} />
      <p className="label" style={{ margin: "0 0 12px" }}>{wait ? `${wait.n} waiting in the queue; oldest first seen ${et(wait.oldest_seen)}.` : "Queue empty: every stored story has a recorded decision."} {p.modelInvalid.length ? `AI answers unusable: ${p.modelInvalid.map((m: any) => `${m.n} × ${m.reason_code.replace("invalid_model_output:", "") || "unknown"}`).join(", ")}.` : "No unusable AI answers."}</p>
      <div className="scroll-x"><table className="tbl rows"><thead><tr><th scope="col">State</th><th scope="col" className="num">Stories</th><th scope="col" className="num">Share</th><th scope="col">Oldest first seen</th></tr></thead>
        <tbody>{p.states.map((x: any) => (<tr key={x.state}><td data-label="State">{STATE_LABEL[x.state] ?? x.state}</td><td data-label="Stories" className="num">{x.n}</td><td data-label="Share" className="num">{p.events ? ((x.n / p.events) * 100).toFixed(1) : "0.0"}%</td><td data-label="Oldest first seen">{et(x.oldest_seen)}</td></tr>))}</tbody></table></div>
    </section>
  );
}

/** What the language model concluded about each analysed story, next to the rule that decided the outcome. */
const BADGE: Record<string, [string, string]> = { verified_original: ["VERIFIED ORIGINAL", "ok"], verified_sec: ["VERIFIED SEC EXHIBIT", "ok"], verified_release: ["VERIFIED ISSUER RELEASE", "ok"],
  generic_link: ["GENERIC LINK", "warn"], content_mismatch: ["CONTENT MISMATCH", "warn"], unavailable: ["UNAVAILABLE", "warn"], unverified: ["UNVERIFIED", "warn"] };
function Badge({ s }: { s?: string }) { const b = s ? BADGE[s] : undefined; return <span className={`chip ${b?.[1] ?? "info"}`}>{b?.[0] ?? "DISCOVERY ONLY"}</span>; }
function AiDecisions({ a, seen }: { a: any; seen: number }) {
  return (
    <section className="sec panel" aria-labelledby="ai-h">
      <PH id="ai-h" icon="layers" title="AI research decisions" end={<span className="label">{seen} stories seen · {a.analysed} analysed by the model · {a.entered} entered</span>} />
      <p className="label" style={{ margin: "0 0 12px" }}>The original document is fetched and checked before the model reads it. The model cites numbered passages; the evidence shown is cut from that document, never written by the model. Fixed rules make the call, and the score must reach 75.</p>
      {a.evidence?.length ? <p className="label" style={{ margin: "0 0 12px" }}>Original documents checked: {a.evidence.map((x: any) => `${x.n} ${(BADGE[x.status]?.[0] ?? x.status).toLowerCase()}`).join(" · ")}. Stories analysed before this check show as discovery only.</p> : null}
      {a.recent.length ? <ul className="items">{a.recent.map((r: any) => (
        <li key={r.id} className="item ai" style={{ alignItems: "flex-start" }}>
          <span className="avatar" aria-hidden="true">{String(r.symbol ?? "—").slice(0, 4)}</span>
          <div className="grow">
            <div className="t"><a href={r.url} target="_blank" rel="noreferrer noopener">{r.title}</a></div>
            <div className="d">{r.symbol} · {String(r.source_id).replace("alpaca:", "")} · published {et(r.published_at)} · decided {et(r.decided_at)}{r.ai?.promptVersion ? ` · prompt ${r.ai.promptVersion}` : ""}{r.ai?.model ? ` · ${r.ai.model}` : ""}</div>
            <div style={{ margin: "4px 0" }}><Badge s={r.evidence?.status} />{r.evidence?.url && r.evidence.url !== r.url ? <> <a className="label" href={r.evidence.url} target="_blank" rel="noreferrer noopener">original document</a></> : null}</div>
            {r.ai ? <details><summary className="label">Evidence and model reasoning</summary><dl className="ai-dl">
              <div><dt>Model read</dt><dd>{r.ai.category}, {r.ai.direction}, {r.ai.material ? "material" : "not material"}</dd></div>
              {r.evidence?.passages?.length ? <div><dt>Verified passage {r.evidence.passages.map((p: any) => p.id).join(", ")}</dt><dd>“{r.evidence.passages.map((p: any) => p.text).join(" ")}”</dd></div>
                : r.ai.quote && <div><dt>Quoted by the model (discovery text)</dt><dd>“{r.ai.quote}”</dd></div>}
              {r.ai.mechanism && <div><dt>Why it could matter</dt><dd>{r.ai.mechanism}</dd></div>}
              {r.ai.invalidation && <div><dt>What would prove it wrong</dt><dd>{r.ai.invalidation}</dd></div>}
            </dl></details> : r.evidence ? <p className="d" style={{ margin: "4px 0 0" }}>Not sent to the model: the original document failed verification ({String(r.evidence.reason).replace(/_/g, " ")}).</p> : <p className="d" style={{ margin: "4px 0 0" }}>Analysed before reasoning was recorded on decisions; the outcome below is from the rules.</p>}
          </div>
          <div className="ai-out"><span className={`chip ${r.verdict === "enter" ? "ok" : r.verdict === "veto" ? "warn" : "info"}`}>{r.verdict === "enter" ? "Entered" : r.verdict === "veto" ? "Vetoed" : "Skipped"}</span>
            <div className="label">{reason(r.reason_code)}</div>{r.adjusted_score !== null && <div className="label">Score {Number(r.adjusted_score).toFixed(0)} / 75</div>}</div>
        </li>))}</ul>
        : <p className="empty">No story has reached the model yet. Stories older than 24 hours, naming several companies, or outside the tradable universe are filtered out before any model call; the Skipped events tab below lists each one with its reason.</p>}
    </section>
  );
}

/** Open positions from the latest reconciled broker snapshot, with the sell-by session from the ledger. */
function Positions({ exposure, cap, exits }: { exposure: any[]; cap: number; exits: any[] }) {
  const due = new Map(exits.map((x: any) => [x.symbol, x.deadline]));
  return (
    <section className="sec panel" aria-labelledby="pos-h">
      <PH id="pos-h" icon="layers" title="Open positions" end={<span className="chip">{exposure.length}</span>} />
      {exposure.length ? <div className="scroll-x"><table className="tbl rows">
        <thead><tr><th scope="col">Symbol</th><th scope="col" className="num">Shares</th><th scope="col" className="num">Avg entry (USD)</th><th scope="col" className="num">Latest mark (USD)</th><th scope="col" className="num">Market value (USD)</th><th scope="col" className="num">Unrealized (USD)</th><th scope="col" className="num">Weight vs cap</th><th scope="col">Sell by session</th></tr></thead>
        <tbody>{exposure.map((p) => (
          <tr key={p.symbol}>
            <td data-label="Symbol"><span className="avatar" aria-hidden="true">{String(p.symbol).slice(0, 4)}</span>{p.symbol}</td>
            <td data-label="Shares" className="num">{qty(p.qty)}</td>
            <td data-label="Avg entry" className="num">{p.avgEntry === null ? "unavailable" : usd(p.avgEntry)}</td>
            <td data-label="Latest mark" className="num">{p.mark === null ? "unavailable" : usd(p.mark)}</td>
            <td data-label="Market value" className="num">{usd(p.marketValue)}</td>
            <td data-label="Unrealized" className={`num ${tone(p.unrealized)}`}>{p.unrealized === null ? "unavailable" : `${signedUsd(p.unrealized)} ${word(p.unrealized)}`}</td>
            <td data-label="Weight vs cap" className="num">{p.weight === null ? "unavailable" : `${weightPct(p.weight)} of ${cap.toFixed(2)}%`}</td>
            <td data-label="Sell by session">{due.get(p.symbol) ?? "on reconcile"}</td>
          </tr>))}</tbody>
      </table></div> : <p className="empty">No open positions: the whole portfolio is in cash. Positions appear here from the next broker snapshot after a fill.</p>}
    </section>
  );
}

/** One factual sentence for Mr Anand, built only from reconciled figures. */
function ownerSummary(c: any): string {
  if (c.equity === null) return "The latest broker value is unavailable, so no summary is shown.";
  const move = c.change === null ? "" : D(c.change).isZero() ? ", unchanged from the $100,000 start" : `, ${D(c.change).isNeg() ? "down" : "up"} ${usd(D(c.change).abs().toFixed(2))} (${pct(c.returnPct)}) from the $100,000 start`;
  const n = c.exposure.length, inv = D(c.equity).gt(0) ? D(c.invested).div(c.equity).mul(100).toFixed(1) : "0.0";
  return `The portfolio is worth ${usd(c.equity)}${move}. ${n ? `${n} position${n === 1 ? " is" : "s are"} open with ${inv}% of the money invested` : "Everything is in cash"}; ${c.closedCount} trade${c.closedCount === 1 ? " has" : "s have"} completed. Paper money at real prices, no guaranteed return.`;
}
export { tinyUsd, ist };
