# Execution proof (V4)

All runs use an isolated in-memory PGlite database, a fake broker (no network), fake SMTP; stage 30 asserts no row under the pilot env. The qualifying fixture goes through the real `runEntries` pipeline, `newsRoute`, `score` (threshold 75), `sizeBuy`, reservation, `submit`, reconciliation, `exitReason` and `sourceWeight` — no injected score, no mocked eligibility.

| Run | Command | Result | Artifact |
|---|---|---|---|
| A. Scripted model | `npx vitest run tests/e2e/stages.test.ts` | 30/30 | in-test |
| B. Real Gemini (gemini-3.8-flash), synthetic input | `npx tsx scripts/e2e-stages.ts` | 30/30 | artifacts/e2e/stages-gemini-3.8-flash-2026-12-16T18-35-55-995Z.json |

## V4 stage list → evidence
| V4 stage | Covered by |
|---|---|
| 01–05 ingestion, original document, issuer, freshness, passages | E2E 9–11, tests/unit/evidence.test.ts |
| 06–08 model, grounding, category | E2E 12–14, golden 30/30 real Gemini |
| 09 financial materiality | guidance in E2E; contract: tests/unit/financials.test.ts (V4, real SEC smoke `scripts/revenue-smoke.mts`) |
| 10–12 source weight, base, adjusted ≥ 75 | E2E 17, tests/property/reachability.test.ts |
| 13–17 policy, session, market data, cash, sizing | E2E 6, 15–18; property tests 4 × 10,000 |
| 18–20 reservation, one intent, one submission | E2E 19–20 |
| 21–22 partial + remaining fill | integration "partial fill then canceled residual…", "duplicate fill and orphan fill…" (E2E itself uses one fill — **gap: not in the single 30-stage run**) |
| 23–24 open position, deadline | E2E 23–24 |
| 25 mandatory exit | integration "final Friday liquidation…" (E2E exits on take-profit) |
| 26–28 flat, P&L, counted once | E2E 25–26, integration duplicate-close test |
| 29 learning once + used next | E2E 27, tests/unit/learning-sequence.test.ts |
| 30 dashboard/cost/report reconciliation | E2E 7–8, 21; cost $0.006 test; reliability test identical totals |

Honest gap: partial fills and the deadline exit are proven in separate integration tests, not inside the single 30-stage sequence. No production order or fill exists.
