# Root-cause analysis: zero trades and a late report (16 Dec 2026)

All figures are from the production database (Supabase, env `pilot`) and `logs/worker-2026-12-16.log`. Verified, not inferred, unless marked.

| # | Symptom | Root cause (verified) | Evidence | Class |
|---|---|---|---|---|
| 1 | Report accepted 10:59 ET instead of 08:45 ET | The worker's DB connection (IPv6 direct host) dropped repeatedly; each tick hung. The first healthy tick at 10:59 froze and sent the report, correctly labelled late. Not a timezone error: `reportTime = open − 45 min` = 13:45 UTC. | outbox id 1: created 15:59:08 UTC, accepted 15:59:15 UTC; session open 14:30 UTC; log shows CONNECTION_CLOSED and no tick output 08:39–10:59 ET | A: defect |
| 2 | Newest news ignored | `fetchNews` paged ascending from `since`, so it stayed on 15 Dec stories | fixed earlier today (fd5d465) | A |
| 3 | Fresh stories never decided | Queue ran oldest-first with a limit of 16, then `break` at 4 model calls: 390 events waited, oldest first seen 08:03 ET | funnel before fix: 1050 events = 660 decided + 390 waiting | A |
| 4 | Most fresh stories rejected as `source_not_allowed` | Alpaca News relays wire press releases under the aggregator id `fiscal.ai`; Benzinga stories are absent from the feed. Origin is now taken from the article host; policy v2 (approved by the operator) allows three named wires only. | 136 → 166 `source_not_allowed` decisions | A (origin) + B (aggregator stays excluded) |
| 5 | One model answer unusable | `maxOutputTokens` 2048 shared with thinking: 1,967 thinking + 67 output tokens, JSON cut off; logged only as `invalid_json` | model_calls id 1 usage | A |
| 6 | No trade from the stories that were analysed | 23 analysed: the model or the deterministic checks rejected each (not material, direction unsupported, quote not in source, liquidity) | decisions by reason | C: strategy limit, kept |

Materiality requires category guidance or regulatory. Earnings, contracts and clinical results that are not regulatory do not qualify. This is a strategy limit (C). It is reported and was deliberately not loosened (rules 9 and 10).

## Incident 16 Dec 18:27:56 UTC: "Application error" on /review (digest 872251051)

- **Symptom.** One dashboard refresh showed the framework error page. The next visit worked.
- **Cause, from the Vercel runtime log.** The connection from Vercel to the Supabase pooler (port 6543) failed with `CONNECT_TIMEOUT`. The failure was thrown during server render, and nothing caught it.
- **Fix (commit 2570996):**
  - Web reads retry transient connection errors (three attempts, 250 ms and 750 ms apart). Reads only, so a retry has no side effect.
  - If the database still does not answer, the page serves this server's last good copy under a dated "Showing the last good copy" banner.
  - With no copy at all, the page shows a "temporarily unavailable" state with a reload link, never wrong values.
  - APIs return 503 JSON.
  - `app/error.tsx` and `global-error.tsx` replace the framework crash page with an auto-retrying recovery page.
- **Proof:**
  - `tests/unit/web-retry.test.ts` and `tests/unit/cache.test.ts` (outage cases).
  - Live: 240 requests across all public routes, 12 at a time, all returned 200, with no crash or degraded page and no error logged.
- **Separate SEC EDGAR timeout.** The `sec_unavailable` warning ran 18:26:33–18:27:33 UTC. It came from the worker on the Mac fetching sec.gov, a different network path from Vercel to Supabase, so the two overlapped in time with no shared cause. Single slow EDGAR responses had been opening and closing this warning every ~30 min. SEC requests now retry once after 2 s on a timeout, 429 or 5xx before an incident opens (`tests/unit/sec-retry.test.ts`). A sustained outage is still reported.
