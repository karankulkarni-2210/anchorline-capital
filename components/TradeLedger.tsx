"use client";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useMemo, useState } from "react";

export interface LedgerRow { id: number; date: string; symbol: string; status: string; filled: string; entry: string; exit: string; pnl: string; pnlTone: string; source: string; due: string; title: string | null }

const CHIP: Record<string, string> = { open: "accent", reducing: "warn", pending: "info", closed: "ok", abandoned: "bad" };

export function TradeLedger({ rows, initialQuery, selected }: { rows: LedgerRow[]; initialQuery: string; selected: number | null }) {
  const [q, setQ] = useState(initialQuery);
  const router = useRouter(), path = usePathname();
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return n ? rows.filter((r) => [r.symbol, r.status, r.source, r.title ?? "", r.date].join(" ").toLowerCase().includes(n)) : rows; }, [q, rows]);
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
      <p className={rows.length === 0 ? "empty" : "label"} aria-live="polite">{shown.length} of {rows.length} positions{rows.length === 0 ? ". No trades yet: every opening needs verified, specific news, so quiet sessions are expected." : ""}</p>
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
