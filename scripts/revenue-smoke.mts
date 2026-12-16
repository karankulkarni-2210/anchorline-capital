// Read-only: real SEC Company Facts check for the production contract decision QBTS (16 Dec) and JBL.
import "./env.ts";
import { annualRevenue, contractMaterial } from "../src/feeds/financials.ts";
for (const s of ["QBTS", "JBL"]) {
  const r = await annualRevenue(s, new Date("2026-12-16T16:46:00Z"), process.env.SEC_USER_AGENT!);
  console.log(s, r && { usd: r.usd.toString(), tag: r.tag, period: `${r.start}..${r.end}`, filed: r.filed, accn: r.accn, url: r.url });
}
