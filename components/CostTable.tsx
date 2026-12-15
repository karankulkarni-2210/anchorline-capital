import { tinyUsd, usd } from "../src/web/format.ts";

export function CostTable({ days }: { days: { date: string; lines: any[]; knownSubtotal: string; unknownItems: string[]; complete: boolean }[] }) {
  if (!days.length) return <p className="muted">No operating costs recorded yet. The worker writes a daily ledger by US Eastern date once it runs.</p>;
  return (
    <div>
      <p className="label">Operating costs are kept separate from paper returns. Unknown items are flagged, never priced at zero.</p>
      {days.map((d) => (
        <section key={d.date} className="sec" aria-label={`Costs for ${d.date}`}>
          <h3>{d.date} (ET) · known subtotal {usd(d.knownSubtotal)}{d.complete ? "" : ` · ${d.unknownItems.length} unknown`}</h3>
          <table className="tbl rows">
            <thead><tr><th scope="col">Category</th><th scope="col">Item</th><th scope="col" className="num">Amount (USD)</th><th scope="col">Basis</th><th scope="col">Evidence</th></tr></thead>
            <tbody>{d.lines.map((l) => <tr key={l.category + l.item}><td data-label="Category">{l.category}</td><td data-label="Item">{l.item}</td><td data-label="Amount" className="num">{tinyUsd(l.amount_usd)}</td><td data-label="Basis">{l.status}{l.rate_source ? ` · ${l.rate_source}` : ""}</td><td data-label="Evidence">{l.evidence ?? "none"}</td></tr>)}</tbody>
          </table>
        </section>))}
    </div>
  );
}
