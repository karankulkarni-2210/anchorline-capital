import { usd, et } from "../src/web/format.ts";
import { EquityPlot, type Session, type Mark } from "./EquityPlot.tsx";
import { PILOT_START } from "../src/web/views.ts";

type Pt = { t: string | Date; equity: string };

/** Equity card: interactive line (hover, touch or arrow keys), a starting-cash rule, gaps for missing marks,
 *  and a data table alternative. Values come only from reconciled broker snapshots. */
export function EquityChart({ points, start, title = "Equity since pilot start", extras }: { points: Pt[]; start: string; title?: string; extras?: { sessions: Session[]; marks: Mark[] } }) {
  const head = (
    <div className="ph">
      <span className="ico" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17l6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg></span>
      <h2 id="eq-h">{title}</h2>
    </div>
  );
  if (!points.length) return <section className="panel chart" aria-labelledby="eq-h">{head}<p className="empty">No reconciled observations yet. The chart starts at the first real broker snapshot; no history is invented.</p></section>;
  const last = points[points.length - 1];
  const serial = points.map((p) => ({ t: new Date(p.t).toISOString(), equity: String(p.equity) }));
  return (
    <figure className="panel chart" style={{ margin: 0 }} aria-labelledby="eq-h">
      {head}
      <p id="eq-d" className="sr-only">{`${points.length} reconciled observations from ${et(points[0].t)} to ${et(last.t)}. Latest equity ${usd(last.equity)} against starting cash ${usd(start)}.`}</p>
      <EquityPlot points={serial} start={String(start)} labelledBy="eq-h eq-d" sessions={extras?.sessions} marks={extras?.marks} pilotStart={PILOT_START} />
      <details style={{ marginTop: 12 }}>
        <summary className="label" style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer" }}>Show data table ({points.length} rows)</summary>
        <div className="scroll-x" style={{ maxHeight: 280, overflowY: "auto" }}>
          <table className="tbl"><thead><tr><th scope="col">Time (ET)</th><th scope="col" className="num">Equity (USD)</th></tr></thead>
            <tbody>{points.slice().reverse().map((p) => <tr key={String(p.t)}><td>{et(p.t)}</td><td className="num">{usd(p.equity)}</td></tr>)}</tbody></table>
        </div>
      </details>
    </figure>
  );
}
