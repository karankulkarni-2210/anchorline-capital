// Shown the instant a view is clicked while its data loads. Same-dimension blocks: no figures, never $0.
export default function Loading() {
  return (
    <div className="loading" role="status" aria-label="Loading the latest reconciled snapshot">
      <div className="loadbar" aria-hidden="true" />
      <div className="wrap" style={{ paddingTop: 32 }} aria-hidden="true">
        <div className="skel" style={{ height: 14, width: 200 }} />
        <div className="skel" style={{ height: 40, width: "min(420px, 80%)", marginTop: 12 }} />
        <div className="kpis" style={{ marginTop: 28 }}>{[0, 1, 2, 3].map((i) => <div key={i} className="skel" style={{ height: 112, borderRadius: 18 }} />)}</div>
        <div className="skel" style={{ height: 380, marginTop: 20, borderRadius: 20 }} />
      </div>
    </div>
  );
}
