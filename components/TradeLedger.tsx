"use client";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useMemo, useState } from "react";

export interface LedgerRow { id: number; date: string; symbol: string; status: string; filled: string; entry: string; exit: string; pnl: string; pnlTone: string; source: string; due: string; title: string | null }

const CHIP: Record<string, string> = { open: "accent", reducing: "warn", pending: "info", closed: "ok", abandoned: "bad" };

export type Pipeline = { seen: number; entered: number; fills: number; verified: number; closed: number };
type Filter = "all" | "open" | "closed";
const isOpen = (r: LedgerRow) => !r.status.startsWith("closed");

// Client-side export of the rows already on screen: no endpoint, nothing written.
function toCsv(rows: LedgerRow[]) {
  const cells = [["US date", "Symbol", "Status", "Filled qty", "Entry", "Exit", "P&L", "Source", "Exit due", "Headline"], ...rows.map((r) => [r.date, r.symbol, r.status, r.filled, r.entry, r.exit, r.pnl, r.source, r.due, r.title ?? ""])];
  return cells.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
}

export function TradeLedger({ rows, initialQuery, selected, pipeline }: { rows: LedgerRow[]; initialQuery: string; selected: number | null; pipeline: Pipeline }) {
  const [q, setQ] = useState(initialQuery);
  const [filter, setFilter] = useState<Filter>("all");
  const router = useRouter(), path = usePathname();
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return rows.filter((r) => (filter === "all" || (filter === "open") === isOpen(r)) && (!n || [r.symbol, r.status, r.source, r.title ?? "", r.date].join(" ").toLowerCase().includes(n)));
  }, [q, rows, filter]);
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(shown)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "anchorline-trade-ledger.csv" });
    a.click(); URL.revokeObjectURL(url);
  };
  const steps: [string, number, string][] = [
    ["Stories seen", pipeline.seen, "Public news and SEC filings checked"],
    ["Passed every check", pipeline.entered, "Verified, specific, sized inside the cap"],
    ["Paper fills", pipeline.fills, "Executions reported by the broker"],
    ["Verified closes", pipeline.verified, `Flat again, both sides filled · ${pipeline.closed} closed in all`],
  ];
  const href = (id: number) => `${path}?trade=${id}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  return (
    <section className="panel" aria-labelledby="ledger-h">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "end", justifyContent: "space-between", marginBottom: 16 }}>
        <div className="ph" style={{ margin: 0 }}>
          <span className="ico" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg></span>
          <h2 id="ledger-h">Trade ledger</h2><span className="chip">{rows.length}</span>
        </div>
        <label className="label" style={{ display: "grid", gap: 4, flex: "1 1 240px", maxWidth: 360 }}>Search symbol, status, source or headline
          <input className="input" type="search" value={q} onChange={(e) => { setQ(e.target.value); router.replace(`${path}${e.target.value ? `?q=${encodeURIComponent(e.target.value)}` : ""}`, { scroll: false }); }} />
        </label>
      </div>
      <ol className="funnel" aria-label="From news to a closed trade">
        {steps.map(([label, n, hint], i) => <li key={label} className={n > 0 ? "on" : ""}><div className="step">Step {i + 1}</div><div className="n">{n.toLocaleString("en-US")}</div><div className="t" style={{ fontWeight: 600, fontSize: 14 }}>{label}</div><div className="label">{hint}</div></li>)}
      </ol>
      <div className="toolbar" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <div className="seg" role="group" aria-label="Show positions">
          {(["all", "open", "closed"] as Filter[]).map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === "all" ? `All (${rows.length})` : f === "open" ? `Open (${rows.filter(isOpen).length})` : `Closed (${rows.filter((r) => !isOpen(r)).length})`}</button>)}
        </div>
        <button type="button" className="btn" onClick={download} disabled={!shown.length}>Download CSV</button>
      </div>
      <p className={rows.length === 0 ? "empty" : "label"} aria-live="polite">{shown.length} of {rows.length} positions{rows.length === 0 ? ". No trades yet in the pilot. A row appears here within a minute of the first paper fill, with its news link, its fills and its sell-by session. Every opening needs verified, specific news, so a quiet session is a valid outcome." : ""}</p>
      {shown.length > 0 && (
        <div className="scroll-x"><table className="tbl rows">
          <thead><tr><th scope="col">US date</th><th scope="col">Symbol</th><th scope="col">Status</th><th scope="col" className="num">Filled qty</th><th scope="col" className="num">Entry / exit (USD)</th><th scope="col" className="num">P&amp;L (USD)</th><th scope="col">Source</th><th scope="col">Exit due</th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.id} aria-selected={selected === r.id}>
              <td data-label="US date">{r.date}</td>
              <td data-label="Symbol"><Link className="rowlink" data-trade={r.id} href={href(r.id)} scroll={false} aria-label={`Open evidence for ${r.symbol}, ${r.status}`}><span className="avatar" aria-hidden="true">{r.symbol.slice(0, 4)}</span>{r.symbol}</Link></td>
              <td data-label="Status"><div><span className={`chip ${CHIP[r.status.split(" ")[0]] ?? "info"}`}>{r.status.split(" · ")[0]}</span>{r.status.includes(" · ") && <div className="label" style={{ marginTop: 4 }}>{r.status.split(" · ").slice(1).join(" · ")}</div>}</div></td>
              <td data-label="Filled qty" className="num">{r.filled}</td>
              <td data-label="Entry / exit" className="num">{r.entry} / {r.exit}</td>
              <td data-label="P&L" className={`num ${r.pnlTone}`}>{r.pnl}</td>
              <td data-label="Source">{r.source}</td>
              <td data-label="Exit due">{r.due}</td>
            </tr>))}
          </tbody>
        </table></div>)}
    </section>
  );
}
