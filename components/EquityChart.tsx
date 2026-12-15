import { usd, et } from "../src/web/format.ts";

type Pt = { t: string | Date; equity: string };
const GAP_MS = 20 * 60_000; // break the line when marks are missing for more than 20 minutes

/** Accessible SVG equity line: direct labels, a starting-cash rule, gaps for missing marks, data table alternative.
 *  Two server-rendered sizes so labels stay legible on phones and desktops; CSS shows one. */
export function EquityChart({ points, start, title = "Equity since pilot start" }: { points: Pt[]; start: string; title?: string }) {
  if (!points.length) return <div className="panel"><h2>{title}</h2><p className="muted">No reconciled observations yet. The chart starts at the first real broker snapshot; no history is invented.</p></div>;
  const last = points[points.length - 1];
  return (
    <figure className="panel chart" style={{ margin: 0 }} aria-labelledby="eq-h">
      <h2 id="eq-h">{title}</h2>
      <p id="eq-d" className="sr-only">{`${points.length} reconciled observations from ${et(points[0].t)} to ${et(last.t)}. Latest equity ${usd(last.equity)} against starting cash ${usd(start)}.`}</p>
      <div className="chart-wide"><Plot points={points} start={start} W={760} H={260} L={64} R={96} /></div>
      <div className="chart-narrow"><Plot points={points} start={start} W={340} H={220} L={66} R={8} /></div>
      <details>
        <summary className="label" style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer" }}>Show data table ({points.length} rows)</summary>
        <div className="scroll-x" style={{ maxHeight: 280, overflowY: "auto" }}>
          <table className="tbl"><thead><tr><th scope="col">Time (ET)</th><th scope="col" className="num">Equity (USD)</th></tr></thead>
            <tbody>{points.slice().reverse().map((p) => <tr key={String(p.t)}><td>{et(p.t)}</td><td className="num">{usd(p.equity)}</td></tr>)}</tbody></table>
        </div>
      </details>
    </figure>
  );
}

function Plot({ points, start, W, H, L, R }: { points: Pt[]; start: string; W: number; H: number; L: number; R: number }) {
  const T = 16, B = 32, narrow = R < 40;
  const xs = points.map((p) => new Date(p.t).getTime()), ys = points.map((p) => Number(p.equity));
  const s = Number(start), lo = Math.min(...ys, s), hi = Math.max(...ys, s), pad = Math.max((hi - lo) * 0.1, 50);
  const y0 = lo - pad, y1 = hi + pad, x0 = xs[0], x1 = Math.max(xs[xs.length - 1], x0 + 1);
  const X = (t: number) => L + ((t - x0) / (x1 - x0)) * (W - L - R), Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const segs: string[] = []; let cur = "";
  points.forEach((_, i) => { const cmd = i === 0 || xs[i] - xs[i - 1] > GAP_MS ? "M" : "L"; if (cmd === "M" && cur) { segs.push(cur); cur = ""; } cur += `${cmd}${X(xs[i]).toFixed(1)},${Y(ys[i]).toFixed(1)}`; });
  segs.push(cur);
  const last = points[points.length - 1], lx = X(xs[xs.length - 1]), ly = Y(ys[ys.length - 1]);
  const ticks = [y0 + pad, (y0 + y1) / 2, y1 - pad];
  const day = (t: string | Date) => (narrow ? et(t).replace(/, \d\d:\d\d ET$/, "") : et(t));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby="eq-h eq-d">
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="#DCE3E8" /><text className="ax" x={L - 8} y={Y(v) + 4} textAnchor="end">{`$${Math.round(v).toLocaleString("en-US")}`}</text></g>)}
      <line x1={L} x2={W - R} y1={Y(s)} y2={Y(s)} stroke="#506373" strokeDasharray="4 4" />
      <text className="ax" x={narrow ? L + 4 : W - R + 6} y={Y(s) + (narrow ? -6 : 4)}>Start $100,000</text>
      {segs.map((d, i) => <path key={i} d={d} fill="none" stroke="#102737" strokeWidth="2" />)}
      {segs.filter((d) => !d.includes("L")).map((d, i) => { const [cx, cy] = d.slice(1).split(","); return <circle key={`p${i}`} cx={cx} cy={cy} r="3" fill="#102737" />; })}
      <circle cx={lx} cy={ly} r="3.5" fill="#102737" />
      <text className="dl" x={narrow ? lx - 6 : Math.min(lx + 8, W - R + 6)} y={ly - 8} textAnchor={narrow ? "end" : "start"}>{usd(last.equity)}</text>
      <text className="ax" x={L} y={H - 8}>{day(points[0].t)}</text>
      <text className="ax" x={W - R} y={H - 8} textAnchor="end">{day(last.t)}</text>
    </svg>
  );
}
