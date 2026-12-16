"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { monotonePath } from "../src/web/curve.ts";

export type Session = { d: string; open: string; close: string; early: boolean };
export type Mark = { id: number | null; side: string; symbol: string; t: string; qty: string };
type Range = "pilot" | "today" | "all";

const GAP_MS = 20 * 60_000; // break the line where marks are missing for more than 20 minutes
const HOUR = 3_600_000;
const TZ = "America/New_York";
const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${money(Math.abs(v))}`;
const when = (t: number) => `${new Date(t).toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} ET`;
const etDate = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD
const dayLabel = (t: number) => new Date(t).toLocaleString("en-US", { timeZone: TZ, weekday: "short", day: "numeric" });
const hhmm = (t: number) => new Date(t).toLocaleString("en-US", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

function niceTicks(lo: number, hi: number, count = 4): number[] {
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) ?? 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

export function EquityPlot({ points, start, labelledBy, sessions = [], marks = [], pilotStart }: {
  points: { t: string; equity: string }[]; start: string; labelledBy: string; sessions?: Session[]; marks?: Mark[]; pilotStart: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const path = usePathname();
  const [W, setW] = useState(760);
  const [idx, setIdx] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  // Dedupe identical timestamps (keep the last mark) so the curve never divides by zero.
  const all = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of points) m.set(new Date(p.t).getTime(), Number(p.equity));
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
  }, [points]);
  const lastDay = all.length ? etDate(all[all.length - 1].t) : "";
  const inPilot = all.filter((p) => etDate(p.t) >= pilotStart);
  const [range, setRange] = useState<Range>(inPilot.length ? "pilot" : "all");
  const pts = range === "all" ? all : range === "pilot" ? inPilot : all.filter((p) => etDate(p.t) === lastDay);
  const s = Number(start);

  const narrow = W < 520, H = narrow ? 250 : 310, L = narrow ? 64 : 78, R = 18, T = 26, B = 36;
  const g = useMemo(() => {
    if (!pts.length) return null;
    // Today: always show the whole regular session, so "not open yet" reads as time to come, not as missing data.
    const today = range === "today" ? sessions.find((x) => x.d === lastDay) : undefined;
    let x0 = pts[0].t, x1 = pts[pts.length - 1].t;
    if (today) { x0 = Math.min(x0, new Date(today.open).getTime() - HOUR); x1 = Math.max(x1, new Date(today.close).getTime()); }
    if (x1 - x0 < HOUR) { x0 -= HOUR / 2; x1 += HOUR / 2; }
    const ys = pts.map((p) => p.v), lo0 = Math.min(...ys, s), hi0 = Math.max(...ys, s), pad = Math.max((hi0 - lo0) * 0.2, 50);
    const y0 = lo0 - pad, y1 = hi0 + pad;
    const X = (t: number) => L + ((t - x0) / (x1 - x0)) * (W - L - R), Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
    const segs: { t: number; v: number }[][] = [];
    pts.forEach((p, i) => { if (i === 0 || p.t - pts[i - 1].t > GAP_MS) segs.push([]); segs[segs.length - 1].push(p); });
    const lines = segs.map((sg) => monotonePath(sg.map((p) => X(p.t)), sg.map((p) => Y(p.v))));
    // One shaded area across the series; spans with no observations are joined by straight lines (never smoothed).
    const area = `${lines.map((d, i) => (i === 0 ? d : d.replace(/^M/, "L"))).join("")}L${X(pts[pts.length - 1].t).toFixed(1)},${H - B}L${X(pts[0].t).toFixed(1)},${H - B}Z`;
    const gaps = segs.slice(1).map((sg, i) => { const a = segs[i][segs[i].length - 1], b = sg[0]; return { x1: X(a.t), y1: Y(a.v), x2: X(b.t), y2: Y(b.v) }; });
    const singles = segs.filter((sg) => sg.length === 1).map((sg) => sg[0]);
    const bands = sessions.map((x) => ({ ...x, a: Math.max(new Date(x.open).getTime(), x0), b: Math.min(new Date(x.close).getTime(), x1) })).filter((x) => x.b > x.a)
      .map((x) => ({ d: x.d, early: x.early, xa: X(x.a), xb: X(x.b) }));
    // Equity at a fill time = last observation at or before it (no interpolation).
    const at = (t: number) => { let v = pts[0].v; for (const p of pts) { if (p.t <= t) v = p.v; else break; } return v; };
    const mk = marks.map((m) => ({ ...m, tt: new Date(m.t).getTime() })).filter((m) => m.tt >= x0 && m.tt <= x1).map((m) => ({ ...m, x: X(m.tt), y: Y(at(m.tt)) }));
    // x labels: hourly ET ticks within a day, day labels across days; never closer than 64 px.
    const xl: { x: number; text: string }[] = [];
    if (x1 - x0 <= 30 * HOUR) {
      const step = [1, 2, 3, 4, 6].find((h) => ((x1 - x0) / (h * HOUR)) * 70 <= W - L - R) ?? 6;
      for (let t = Math.ceil(x0 / (step * HOUR)) * step * HOUR; t <= x1; t += step * HOUR) xl.push({ x: X(t), text: hhmm(t) });
    } else {
      let prev = "";
      for (const p of pts) { const d = dayLabel(p.t); if (d !== prev) { const x = X(p.t); if (!xl.length || x - xl[xl.length - 1].x >= 64) xl.push({ x, text: d }); prev = d; } }
    }
    // Stats for the visible range.
    let peak = -Infinity, mdd = 0;
    for (const p of pts) { peak = Math.max(peak, p.v); mdd = Math.max(mdd, (peak - p.v) / peak); }
    return { X, Y, lines, area, gaps, singles, bands, mk, xl, ticks: niceTicks(y0, y1), hi: Math.max(...ys), lo: Math.min(...ys), mdd, first: pts[0].v, last: pts[pts.length - 1].v };
  }, [pts, s, W, H, L, range, sessions, marks, lastDay]);

  const pick = (clientX: number) => {
    const el = box.current; if (!el || !g) return;
    const r = el.getBoundingClientRect(), x = ((clientX - r.left) / r.width) * W;
    let best = 0, bd = Infinity;
    pts.forEach((p, i) => { const d = Math.abs(g.X(p.t) - x); if (d < bd) { bd = d; best = i; } });
    setIdx(best);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const last = pts.length - 1, cur = idx ?? last;
    const next = e.key === "ArrowLeft" ? Math.max(0, cur - 1) : e.key === "ArrowRight" ? Math.min(last, cur + 1) : e.key === "Home" ? 0 : e.key === "End" ? last : e.key === "Escape" ? null : undefined;
    if (next !== undefined) { e.preventDefault(); setIdx(next); }
  };
  const choose = (r: Range) => { setRange(r); setIdx(null); };

  const ranges: [Range, string, number][] = [["pilot", "Pilot", inPilot.length], ["today", "Today", all.filter((p) => etDate(p.t) === lastDay).length], ["all", "All", all.length]];
  const toolbar = (
    <div className="toolbar" style={{ justifyContent: "space-between", marginBottom: 12 }}>
      <div className="seg" role="group" aria-label="Chart range">
        {ranges.map(([k, label, n]) => <button key={k} type="button" aria-pressed={range === k} disabled={!n} aria-label={`${label}: ${n} observation${n === 1 ? "" : "s"}`} onClick={() => choose(k)}>{label}</button>)}
      </div>
      <div className="legend" aria-hidden="true">
        <span><i style={{ background: "var(--accent)" }} />Equity</span>
        <span><i style={{ background: "rgba(255,255,255,0.14)", height: 10, width: 12 }} />Market hours</span>
        {marks.length > 0 && <span><i style={{ background: "var(--gain)", width: 8, height: 8, borderRadius: 2 }} />Buy · <i style={{ background: "var(--loss)", width: 8, height: 8, borderRadius: 2, marginLeft: 4 }} />Sell</span>}
        <span><i style={{ background: "repeating-linear-gradient(90deg,#CFC6BA 0 4px,transparent 4px 8px)" }} />Start $100,000</span>
      </div>
    </div>
  );
  if (!g || !pts.length) return <div>{toolbar}<p className="empty">No reconciled observations in this range.</p></div>;

  const shown = Math.min(idx ?? pts.length - 1, pts.length - 1), p = pts[shown], px = g.X(p.t), py = g.Y(p.v), delta = p.v - s;
  const near = g.mk.filter((m) => Math.abs(m.tt - p.t) <= 5 * 60_000);
  const tipLeft = Math.min(Math.max(px, 110), W - 110), above = py > 110;
  const rangeChange = g.last - g.first;
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
        <div aria-hidden="true">
          <p className="readout">{money(p.v)}</p>
          <p className="label" style={{ margin: 0 }}><span className={delta > 0 ? "gain" : delta < 0 ? "loss" : ""}>{signed(delta)}</span> vs $100,000 start · {idx === null ? `latest, ${when(p.t)}` : when(p.t)}</p>
        </div>
      </div>
      {toolbar}
      <div ref={box} className="plot" tabIndex={0} role="group" aria-labelledby={labelledBy} aria-describedby="eq-keys"
        onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setIdx(null)}
        onKeyDown={onKey} onFocus={() => setIdx((i) => i ?? pts.length - 1)} onBlur={() => setIdx(null)}>
        <span id="eq-keys" className="sr-only">Use the left and right arrow keys to step through the reconciled values.</span>
        <span className="sr-only" aria-live="polite">{idx === null ? "" : `${when(p.t)}: equity ${money(p.v)}, ${signed(delta)} versus the $100,000 start.`}</span>
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
          <defs>
            <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#F2994A" stopOpacity="0.26" /><stop offset="70%" stopColor="#F2994A" stopOpacity="0.04" /><stop offset="100%" stopColor="#F2994A" stopOpacity="0" /></linearGradient>
            <filter id="eqGlow" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          </defs>
          {g.bands.map((b) => <g key={b.d}><rect x={b.xa} y={T - 8} width={b.xb - b.xa} height={H - B - T + 8} fill="#FFFFFF" fillOpacity="0.035" rx="6" />
            {b.xb - b.xa > 70 && <text className="ax" x={b.xa + 8} y={T + 6} style={{ fontSize: 11 }}>{b.early ? "Early close" : "Market open"}</text>}</g>)}
          {g.ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={g.Y(v)} y2={g.Y(v)} stroke="#2F2B27" /><text className="ax" x={L - 10} y={g.Y(v) + 4} textAnchor="end">{`$${Math.round(v).toLocaleString("en-US")}`}</text></g>)}
          <line x1={L} x2={W - R} y1={g.Y(s)} y2={g.Y(s)} stroke="#CFC6BA" strokeOpacity="0.6" strokeDasharray="4 5" />
          {pts.length > 1 && <path d={g.area} fill="url(#eqFill)" />}
          {g.gaps.map((q, i) => <line key={`g${i}`} x1={q.x1} y1={q.y1} x2={q.x2} y2={q.y2} stroke="#F2994A" strokeOpacity="0.5" strokeWidth="1.5" strokeDasharray="2 5" strokeLinecap="round" />)}
          {g.lines.map((d, i) => <path key={`l${i}`} d={d} fill="none" stroke="#F2994A" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" filter="url(#eqGlow)" />)}
          {g.singles.map((q) => <circle key={q.t} cx={g.X(q.t)} cy={g.Y(q.v)} r="3.5" fill="#F2994A" />)}
          {g.xl.map((l, i) => <text key={i} className="ax" x={l.x} y={H - 10} textAnchor="middle">{l.text}</text>)}
          <line x1={px} x2={px} y1={T} y2={H - B} stroke="#CFC6BA" strokeOpacity={idx === null ? 0 : 0.55} strokeDasharray="3 4" />
          <line x1={L} x2={px} y1={py} y2={py} stroke="#CFC6BA" strokeOpacity={idx === null ? 0 : 0.35} strokeDasharray="3 4" />
          <circle cx={px} cy={py} r="7" fill="#F4EFE8" stroke="#1C1A18" strokeWidth="3" />
          <circle cx={px} cy={py} r="11" fill="none" stroke="#F2994A" strokeOpacity="0.45" strokeWidth="2" />
        </svg>
        {/* Fill markers sit above the svg as real links to the trade's evidence. */}
        {g.mk.map((m, i) => {
          const buy = m.side === "buy", style = { left: `${(m.x / W) * 100}%`, top: `${((m.y + (buy ? 16 : -16)) / H) * 100}%` };
          const body = <><span className={`tri ${buy ? "up" : "down"}`} aria-hidden="true" /><span className="sr-only">{`${buy ? "Bought" : "Sold"} ${m.qty} ${m.symbol} at ${when(m.tt)}`}</span></>;
          return m.id !== null
            ? <Link key={i} className="fillmark" style={style} href={`${path}?trade=${m.id}`} scroll={false} title={`${buy ? "Buy" : "Sell"} ${m.symbol} · ${when(m.tt)}`}>{body}</Link>
            : <span key={i} className="fillmark" style={style} title={`${buy ? "Buy" : "Sell"} ${m.symbol} · ${when(m.tt)}`}>{body}</span>;
        })}
        {pts.length < 2 && <p className="note">{range === "today" ? "One snapshot so far today. The line grows once a minute while the worker runs." : "Only one observation in this range."}</p>}
        {idx !== null && (
          <div className="tip" aria-hidden="true" style={{ left: `${(tipLeft / W) * 100}%`, top: `${(py / H) * 100}%`, transform: above ? "translate(-50%, calc(-100% - 18px))" : "translate(-50%, 18px)" }}>
            <span className={`badge ${delta < 0 ? "loss" : ""}`}>{delta < 0 ? "▼" : "▲"}</span>
            <span><span className="tl">{when(p.t)}</span><br /><span className="tv">{money(p.v)}</span> <span className={`tl ${delta > 0 ? "gain" : delta < 0 ? "loss" : ""}`}>{signed(delta)}</span>
              {near.map((m, i) => <span key={i} className="tl" style={{ display: "block" }}>{m.side === "buy" ? "Bought" : "Sold"} {m.qty} {m.symbol}</span>)}</span>
          </div>
        )}
      </div>
      <div className="stats">
        <div><div className="label">Change in range</div><div className={`v ${rangeChange > 0 ? "gain" : rangeChange < 0 ? "loss" : ""}`}>{signed(rangeChange)}</div></div>
        <div><div className="label">High</div><div className="v">{money(g.hi)}</div></div>
        <div><div className="label">Low</div><div className="v">{money(g.lo)}</div></div>
        <div><div className="label">Max drawdown</div><div className={`v ${g.mdd > 0 ? "loss" : ""}`}>{(g.mdd * 100).toFixed(2)}%</div></div>
      </div>
    </div>
  );
}
