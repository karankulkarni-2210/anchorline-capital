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
