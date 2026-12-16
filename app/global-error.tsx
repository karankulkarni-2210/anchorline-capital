"use client";
// Used only if the root layout itself fails; keeps the page readable without app styles.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en"><body style={{ fontFamily: "system-ui, sans-serif", padding: 32, color: "#102737", background: "#F7F9FA" }}>
      <h1 style={{ fontSize: 20 }}>Anchorline Capital — temporarily unavailable</h1>
      <p>The dashboard could not load. Trading, exits and reports run separately and are not affected.{error.digest ? ` Reference ${error.digest}.` : ""}</p>
      <button type="button" onClick={reset} style={{ padding: "10px 16px", minHeight: 44 }}>Try again</button>
    </body></html>
  );
}
