"use client";
import { useEffect } from "react";
// Last line of defence: an unexpected server error shows a recoverable page, never the raw framework error.
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { const t = setTimeout(reset, 4000); return () => clearTimeout(t); }, [reset]); // one automatic retry
  return (
    <main id="main" className="wrap" style={{ padding: "48px 0" }}>
      <section className="banner warn" role="alert">
        <h2>This view could not load just now</h2>
        <p>The page will retry automatically in a few seconds. Trading, exits and reports run in a separate worker and are not affected.{error.digest ? ` Reference ${error.digest}.` : ""}</p>
        <p><button type="button" className="btn" onClick={reset}>Try again</button></p>
      </section>
    </main>
  );
}
