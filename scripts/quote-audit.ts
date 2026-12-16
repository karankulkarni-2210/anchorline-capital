// Read-only: compares IEX top-of-book with the SIP national best bid/offer around a decision time (historical SIP
// is available on the free plan for data older than 15 minutes). GET requests on data.alpaca.markets only.
//   npx tsx scripts/quote-audit.ts JBL 2026-12-16T16:36:00Z
import "./env.ts";
const [sym, at] = process.argv.slice(2);
const start = new Date(new Date(at).getTime() - 60_000).toISOString(), end = new Date(new Date(at).getTime() + 60_000).toISOString();
const h = { "APCA-API-KEY-ID": process.env.ALPACA_KEY_ID!, "APCA-API-SECRET-KEY": process.env.ALPACA_SECRET_KEY! };
for (const feed of ["iex", "sip"]) {
  const r = await fetch(`https://data.alpaca.markets/v2/stocks/${sym}/quotes?start=${start}&end=${end}&feed=${feed}&limit=1000`, { headers: h, redirect: "error" });
  if (!r.ok) { console.log(feed, "HTTP", r.status); continue; }
  const qs = ((await r.json()).quotes ?? []).filter((q: any) => q.bp > 0 && q.ap > 0 && q.ap >= q.bp);
  const bps = qs.map((q: any) => ((q.ap - q.bp) / ((q.ap + q.bp) / 2)) * 1e4).sort((a: number, b: number) => a - b);
  const med = bps.length ? bps[Math.floor(bps.length / 2)] : null;
  console.log(JSON.stringify({ sym, feed, window: [start, end], quotes: qs.length, medianSpreadBps: med && +med.toFixed(2), minBps: bps[0] && +bps[0].toFixed(2), maxBps: bps.at(-1) && +bps.at(-1).toFixed(2) }));
}
