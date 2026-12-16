# Rejection analysis (V4) — read-only, pilot env, as of 16 Dec 2026 ~18:50 UTC

First-failure counts (each story has exactly one decision; denominator 1,179 stored stories; pending 0).

| Stage | Entering | Rejected here | Main reason |
|---|---|---|---|
| Freshness (≤24 h) | 1,179 | 606 | stale_over_24h (startup backfill + old syndications) |
| Allowed source | 573 | 437 | source_not_allowed — all `alpaca:fiscal.ai` (aggregator; 30 were wire releases under policy v1) |
| Universe | 136 | 33 | outside_universe |
| Verified original document | 103 | 6 | evidence_unavailable 4, generic link 1, quote not visible 1 |
| Model analysis | 97 (98 calls) | 1 invalid + 45 model skips | routine/immaterial/unclear direction |
| Positive direction | 51 | 2 | direction_negative |
| Grounded quote | 49 | 4 vetoes | quote_not_in_source (2 were false: NGVT, ABM — fixed; CRTO correct: $1.5bn vs $1.2bn) |
| Material | 45 | 44 | not_material_event 33, contract_threshold_unverified 11 |
| Market (liquidity, spread) | 1 | 1 | JBL spread 132.95 bps (IEX) |
| Scored | 0 | — | — |
| Orders / fills / cycles | 0 / 0 / 0 | | |

- **Never reached scoring: 1,179 / 1,179 = 100%.** Highest valid score: none computed. JBL would have scored 85 (SEC primary 25 + material 40 + age ~4 h 20) had it passed the spread check.
- Score distribution: no stored scores; no artificial scores assigned.
- Confirmed technical rejections: 2 false grounding vetoes (NGVT, ABM; both were `other`/`earnings`, so not material anyway — no eligibility change) + 11 contracts never checked against revenue (10 disclose no value; QBTS $15M vs $24.6M FY2025 revenue = 61% but no term stated → still rejected under current rule). **Eligibility changed by a defect: 0 under current rules.**
- Input-coverage rejection that blocked a genuine candidate: 1 (JBL, IEX spread vs NBBO 27.6 bps measured with `scripts/quote-audit.ts`).
- Legitimate rejections: all others (1,163).

## Strongest rejected candidates (evidence-backed)
| Ticker | Event | Source | Earliest failed condition | Defect? |
|---|---|---|---|---|
| JBL | 8-K Item 2.02: FY2027 outlook raised to $50.4B revenue | SEC 0001628280-26-079456 | spread 132.95 bps on IEX (NBBO 27.6) | input coverage |
| QBTS | 8-K: $15M gate-model system sale | SEC 0001907982-26-000196 | contract_threshold_unverified (revenue not fetched); would now pass materiality (61%) under the owner's total-value decision; not replayed into history | defect fixed |
Only 2 candidates had enough evidence to analyse; no profitability claim is made.
Queries: see `docs/v4-queries.sql`.
