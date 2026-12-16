"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { monotonePath } from "../src/web/curve.ts";

const GAP_MS = 20 * 60_000; // break the line where marks are missing for more than 20 minutes
const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${money(Math.abs(v))}`;
const when = (t: number) => `${new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} ET`;
const dayLabel = (t: number) => new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", day: "numeric" });
const timeLabel = (t: number) => new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });

function niceTicks(lo: number, hi: number, count = 4): number[] {
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) ?? 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

export function EquityPlot({ points, start, labelledBy }: { points: { t: string; equity: string }[]; start: string; labelledBy: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  const [idx, setIdx] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  // Dedupe identical timestamps (keep the last mark) so the curve never divides by zero.
  const pts = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of points) m.set(new Date(p.t).getTime(), Number(p.equity));
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
  }, [points]);
  const s = Number(start);

  const narrow = W < 520, H = narrow ? 240 : 300, L = narrow ? 64 : 76, R = 16, T = 20, B = 36;
  const g = useMemo(() => {
    const ys = pts.map((p) => p.v), lo0 = Math.min(...ys, s), hi0 = Math.max(...ys, s), pad = Math.max((hi0 - lo0) * 0.18, 60);
    const y0 = lo0 - pad, y1 = hi0 + pad, x0 = pts[0].t, x1 = Math.max(pts[pts.length - 1].t, x0 + 1);
    const X = (t: number) => L + ((t - x0) / (x1 - x0)) * (W - L - R), Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
    const segs: { t: number; v: number }[][] = [];
    pts.forEach((p, i) => { if (i === 0 || p.t - pts[i - 1].t > GAP_MS) segs.push([]); segs[segs.length - 1].push(p); });
    const lines = segs.map((sg) => monotonePath(sg.map((p) => X(p.t)), sg.map((p) => Y(p.v))));
    // One shaded area across the whole series; spans with no observations are joined by straight lines (never smoothed).
    const area = `${lines.map((d, i) => (i === 0 ? d : d.replace(/^M/, "L"))).join("")}L${X(pts[pts.length - 1].t).toFixed(1)},${H - B}L${X(pts[0].t).toFixed(1)},${H - B}Z`;
    const gaps = segs.slice(1).map((sg, i) => { const a = segs[i][segs[i].length - 1], b = sg[0]; return { x1: X(a.t), y1: Y(a.v), x2: X(b.t), y2: Y(b.v) }; });
    const singles = segs.filter((sg) => sg.length === 1).map((sg) => sg[0]);
    // x labels: first point, each new ET day, last point; drop any closer than 72px to the previous one.
    const xl: { x: number; text: string }[] = [];
    let prevDay = "";
    pts.forEach((p, i) => {
      const d = dayLabel(p.t), isEdge = i === 0 || i === pts.length - 1;
      if (d !== prevDay || isEdge) { const text = d !== prevDay ? d : timeLabel(p.t); const x = X(p.t); if (!xl.length || x - xl[xl.length - 1].x >= 72) xl.push({ x, text }); prevDay = d; }
    });
    return { X, Y, lines, area, gaps, singles, ticks: niceTicks(y0, y1), xl };
  }, [pts, s, W, H, L]);

  const pick = (clientX: number) => {
    const el = box.current; if (!el) return;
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

  const shown = idx ?? pts.length - 1, p = pts[shown], px = g.X(p.t), py = g.Y(p.v), delta = p.v - s;
  const tipLeft = Math.min(Math.max(px, 90), W - 90), above = py > 90;
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
        <div aria-hidden="true">
          <p className="readout">{money(p.v)}</p>
          <p className="label" style={{ margin: 0 }}><span className={delta > 0 ? "gain" : delta < 0 ? "loss" : ""}>{signed(delta)}</span> vs $100,000 start · {idx === null ? "latest" : when(p.t)}</p>
        </div>
        <div className="legend" aria-hidden="true"><span><i style={{ background: "var(--accent)" }} />Equity</span><span><i style={{ background: "repeating-linear-gradient(90deg,#F2994A 0 2px,transparent 2px 6px)" }} />No observations</span><span><i style={{ background: "repeating-linear-gradient(90deg,#CFC6BA 0 4px,transparent 4px 8px)" }} />Start $100,000</span></div>
      </div>
      <div ref={box} className="plot" tabIndex={0} role="group" aria-labelledby={labelledBy} aria-describedby="eq-keys"
        onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setIdx(null)}
        onKeyDown={onKey} onFocus={() => setIdx((i) => i ?? pts.length - 1)} onBlur={() => setIdx(null)}>
        <span id="eq-keys" className="sr-only">Use the left and right arrow keys to step through the reconciled values.</span>
        <span className="sr-only" aria-live="polite">{idx === null ? "" : `${when(p.t)}: equity ${money(p.v)}, ${signed(delta)} versus the $100,000 start.`}</span>
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
          <defs>
            <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#F2994A" stopOpacity="0.32" /><stop offset="100%" stopColor="#F2994A" stopOpacity="0" /></linearGradient>
            <filter id="eqGlow" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          </defs>
          {g.ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={g.Y(v)} y2={g.Y(v)} stroke="#2F2B27" /><text className="ax" x={L - 10} y={g.Y(v) + 4} textAnchor="end">{`$${Math.round(v).toLocaleString("en-US")}`}</text></g>)}
          <line x1={L} x2={W - R} y1={g.Y(s)} y2={g.Y(s)} stroke="#CFC6BA" strokeOpacity="0.7" strokeDasharray="4 5" />
          {pts.length > 1 && <path d={g.area} fill="url(#eqFill)" />}
          {g.gaps.map((q, i) => <line key={`g${i}`} x1={q.x1} y1={q.y1} x2={q.x2} y2={q.y2} stroke="#F2994A" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="2 5" strokeLinecap="round" />)}
          {g.lines.map((d, i) => <path key={`l${i}`} d={d} fill="none" stroke="#F2994A" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" filter="url(#eqGlow)" />)}
          {g.singles.map((q) => <circle key={q.t} cx={g.X(q.t)} cy={g.Y(q.v)} r="3.5" fill="#F2994A" />)}
          {g.xl.map((l, i) => <text key={i} className="ax" x={l.x} y={H - 10} textAnchor={i === 0 ? "start" : i === g.xl.length - 1 ? "end" : "middle"}>{l.text}</text>)}
          <line x1={px} x2={px} y1={T} y2={H - B} stroke="#CFC6BA" strokeOpacity={idx === null ? 0 : 0.55} strokeDasharray="3 4" />
          <line x1={L} x2={px} y1={py} y2={py} stroke="#CFC6BA" strokeOpacity={idx === null ? 0 : 0.35} strokeDasharray="3 4" />
          <circle cx={px} cy={py} r="7" fill="#F4EFE8" stroke="#1C1A18" strokeWidth="3" />
          <circle cx={px} cy={py} r="11" fill="none" stroke="#F2994A" strokeOpacity="0.45" strokeWidth="2" />
        </svg>
        {idx !== null && (
          <div className="tip" aria-hidden="true" style={{ left: `${(tipLeft / W) * 100}%`, top: `${(py / H) * 100}%`, transform: above ? "translate(-50%, calc(-100% - 18px))" : "translate(-50%, 18px)" }}>
            <span className={`badge ${delta < 0 ? "loss" : ""}`}>{delta < 0 ? "▼" : "▲"}</span>
            <span><span className="tl">{when(p.t)}</span><br /><span className="tv">{money(p.v)}</span> <span className={`tl ${delta > 0 ? "gain" : delta < 0 ? "loss" : ""}`}>{signed(delta)}</span></span>
          </div>
        )}
      </div>
    </div>
  );
}
