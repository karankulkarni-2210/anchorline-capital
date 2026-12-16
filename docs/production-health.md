# Production health (16 Dec 2026, 11:51 ET)

| Component | State | Evidence |
|---|---|---|
| Broker (Alpaca paper) | Healthy | Fast tick reconciles every minute; equity $100,000.00; 0 positions |
| News funnel | Degraded (throughput) | 1,085 stored; 289 waiting; residual 0; about 4 model reads a pass, each pass about 2.3 min |
| Model (Gemini, gemini-3.8-flash, standard tier) | Healthy | 38 analysed; 1 unusable (truncated before the fix); usage recorded per call |
| Report delivery | Recovered | 16 Dec report accepted 10:59 ET (late, labelled late); 17 Dec due 08:45 ET with watchdog at 09:10 ET |
| Execution | Unknown (no orders yet) | 0 orders, 0 fills: no candidate has passed every check |
| Learning | Ready | Awaiting the first completed trade |
| Worker host | Degraded risk | Runs on the student's Mac (terminal tab); stops if the Mac sleeps or the lid closes |
| Dashboard (Vercel) | Healthy | https://anchorline-capital-pi.vercel.app/review |

Costs: model tokens are priced per call when a price config exists. Any item without a known rate is listed as unknown and is never counted as $0. The billing tier observed in the usage metadata is `standard`. Whether the key is on the free tier is UNVERIFIED from code.
