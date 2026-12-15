"use client";
import { useState } from "react";

export function Tabs({ tabs }: { tabs: { id: string; label: string; content: React.ReactNode }[] }) {
  const [active, setActive] = useState(tabs[0].id);
  const move = (dir: number) => { const i = tabs.findIndex((t) => t.id === active); const n = tabs[(i + dir + tabs.length) % tabs.length]; setActive(n.id); document.getElementById(`tab-${n.id}`)?.focus(); };
  return (
    <div>
      <div className="tabs" role="tablist" aria-label="Desk detail">
        {tabs.map((t) => <button key={t.id} id={`tab-${t.id}`} className="tab" role="tab" aria-selected={active === t.id} aria-controls={`panel-${t.id}`} tabIndex={active === t.id ? 0 : -1}
          onClick={() => setActive(t.id)} onKeyDown={(e) => { if (e.key === "ArrowRight") move(1); if (e.key === "ArrowLeft") move(-1); }}>{t.label}</button>)}
      </div>
      {tabs.map((t) => <div key={t.id} id={`panel-${t.id}`} role="tabpanel" aria-labelledby={`tab-${t.id}`} hidden={active !== t.id}>{t.content}</div>)}
    </div>
  );
}
