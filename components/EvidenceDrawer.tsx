"use client";
import { useEffect, useRef } from "react";
import { useRouter, usePathname } from "next/navigation";

/** 480px evidence drawer (full screen on phones). Escape or Close returns focus to the row and keeps the filter. */
export function EvidenceDrawer({ tradeId, query, title, children }: { tradeId: number; query: string; title: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter(), path = usePathname();
  const close = () => {
    router.replace(`${path}${query ? `?q=${encodeURIComponent(query)}` : ""}`, { scroll: false });
    setTimeout(() => (document.querySelector(`[data-trade="${tradeId}"]`) as HTMLElement | null)?.focus(), 50);
  };
  useEffect(() => {
    const el = ref.current!;
    el.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      if (e.key === "Tab") {
        const f = [...el.querySelectorAll<HTMLElement>("a[href],button,summary,[tabindex]:not([tabindex='-1'])")];
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradeId]);
  return (
    <>
      <div className="scrim" onClick={close} aria-hidden="true" />
      <div ref={ref} className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-h">
        <button className="btn close" onClick={close}>Close</button>
        <h1 id="drawer-h" style={{ fontSize: 20, lineHeight: "28px", paddingRight: 96 }}>{title}</h1>
        {children}
      </div>
    </>
  );
}
