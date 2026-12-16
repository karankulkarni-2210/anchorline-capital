# Execution recovery (16 Dec 2026, from 11:35 ET)

Root causes: [root-cause-analysis.md](root-cause-analysis.md). Verification: [verification-report.md](verification-report.md). Live state: [production-health.md](production-health.md).

## Fixes

| Area | Change | File |
|---|---|---|
| Queue | Up to 120 events examined per pass. Once the model budget is spent (4 calls or 45 s), the loop moves on (`continue`) so deterministic rejections are still decided. A hard stop at 80 s; the news lease is now 180 s. | src/strategy/pipeline.ts, src/worker.ts |
| Origin | Origin is re-derived from the article URL at decision time, so events stored before 11:25 ET are judged by their real publisher. Stored rows are never rewritten. Lookalike hosts are rejected (tested). | src/strategy/pipeline.ts |
| Gemini | `maxOutputTokens` 8192; `finishReason` recorded; codes OUTPUT_TRUNCATED, EMPTY_RESPONSE, INVALID_JSON, SCHEMA_MISMATCH, RATE_LIMITED, PROVIDER_TIMEOUT, SAFETY_BLOCKED, MODEL_UNAVAILABLE; one structural retry; tokens summed across attempts; billed tokens of a failed retry are recorded under a one-off key (no lost cost, no poisoned cache) | src/ai/gemini.ts |
| Decisions | `invalid_model_output:<CODE>` instead of a generic code | src/strategy/pipeline.ts |
| Hung worker | A tick running longer than 240 s exits the process; the npm loop restarts it in 15 s with fresh connections. Ctrl-C no longer closes the DB under a running tick. | src/loop.ts, scripts/worker.ts |
| Restart safety | Orders left `reserved` by a restart: a sell is submitted (exits must go out); a buy expires and its cash is released (its limit was priced on an old quote). Found by the independent checker. | src/broker/dispatch.ts |
| Report watchdog | From open −20 min until SMTP accepts, incident `report_late:<date>` is open (warn; critical after the open). Resolved on acceptance. The report still goes once, labelled late. Destination unchanged. | src/worker.ts |
| Dashboard | News funnel (every stored story in exactly one state, residual shown), Report health (due vs accepted, next scheduled send in ET and IST), "0 open" in place of "All clear", "Learning ready — awaiting the first completed trade", model id on AI decisions | components/Views.tsx, src/accounting/{funnel,portfolio}.ts |
| Reconciliation | `npx tsx scripts/funnel.ts` (read-only role) prints stage counts, units and the unexplained residual; exits 2 if the residual is not 0 | scripts/funnel.ts |

Not changed: score threshold 75, materiality rule, 10% cap, cash floor, 3-session exit, policy ledger, report destination, Alpaca paper host allowlist.
