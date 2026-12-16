# Independent verification (V4)

**Maker:** reachability matrix and tests, read-only production audit, contract-revenue gap fix, grounding normalization fix (test failed on the old code), dashboard diagnostics, 126-load reliability test, panel update.
**Checker:** risk-compliance-checker agent, separate context, read the code and ran its own probes. It found 3 HIGH and 3 MED/LOW defects in the first contract parser: a quote cut mid-number ("0-year"), a dropped currency prefix (C$ → $), the first $ figure winning, a trailing currency (CAD), several terms or a ceiling ("up to"), and NaN dates. All fixed: amount and term are now parsed from the whole cited passages, any ambiguity or non-USD fails closed, and a revenue lookup failure opens a visible `sec_financials` incident. Each input is a regression test in `tests/unit/financials.test.ts`. Not checked by the checker: SEC request rate (shares the 4 req/s secGet throttle).

| Gate | Result |
|---|---|
| Typecheck | clean |
| Full suite | 125/125 tests, 23 files (incl. 4 × 10,000 property scenarios, 30-stage E2E, golden, reliability) |
| Production build | compiles |
| Lint | not configured in this repo (no ESLint config); not run |
| Migrations | none in V4 |
| Risk rules, threshold 75, 10% cap, source weights | unchanged (`git diff` touches no sizing/score/learning/policy code) |
| Deploy | commit 901a6dd → https://anchorline-capital-pi.vercel.app |
| Live smoke (clean fetch, content checked) | /review, /review/family, /review/owner: 200, no Application error, no degraded or unavailable state; new panel present on /review |
| Production records | orders 0, fills 0, non-pilot decisions 0, pilot decisions 1,179 (unchanged), learning updates 0, worker restarted on new code (heartbeat 18:59:59 UTC) |
