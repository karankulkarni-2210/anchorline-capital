# Verification report: execution recovery (16 Dec 2026, ~11:55 ET)

Status values: PASS / FAIL / BLOCKED / UNVERIFIED / PENDING PRODUCTION VERIFICATION. Mocked evidence and real evidence are kept separate.

## Mocked (isolated PGlite, fake broker, fake SMTP and fake model; no network)

`npx vitest run`: **67/67 pass** (12 files). `npx tsc --noEmit`: clean. `next build`: passes. ESLint: no config in the repo (UNVERIFIED).

| Claim | Test | Status |
|---|---|---|
| A stale backlog never starves a fresh catalyst | pilot.test "a backlog of stale stories…" | PASS |
| Cut-off answer retried once, recovers, both attempts' tokens recorded | gemini-recovery | PASS |
| A second cut-off is OUTPUT_TRUNCATED; no third call | gemini-recovery | PASS |
| SCHEMA_MISMATCH is never retried | gemini-recovery | PASS |
| RATE_LIMITED gets 3 attempts; a SAFETY block gets 1 | gemini-recovery | PASS |
| Billed tokens of a failed retry are recorded; the cache is not poisoned | gemini-recovery | PASS |
| Watchdog fires once for a hung tick, never for a normal one | loop.test | PASS |
| Report not accepted by open−20 min opens an incident; acceptance resolves it; one email only | pilot.test "report watchdog…" | PASS |
| Permanent SMTP auth failure: no retries, critical send-failed and late incidents | pilot.test | PASS |
| Stranded `reserved` sell is submitted once; stranded buy expires and its cash is released | pilot.test "orders stranded…" | PASS |
| Old stored aggregator event with a wire URL is judged by its wire origin; a lookalike host stays excluded; the stored row is unchanged | pilot.test "a press release relayed…" | PASS |
| Existing safety tests (cap, cash, 3-session exit, duplicate fill, learning once, policy auth) | existing suite | PASS |
| Golden dataset: 30 labelled cases, ≥29/30, zero unsafe approvals | tests/golden/ is empty | **FAIL (not built)** |
| Real Gemini evaluation on the golden set | none | **UNVERIFIED** |

## Real (production, read-only checks)

| Claim | Evidence | Status |
|---|---|---|
| Funnel reconciles: every stored event is in exactly one state | `scripts/funnel.ts` at 16:51 UTC: 1,085 events, 796 decisions, residual 0 | PASS |
| Queue drains | waiting fell 390 → 289 between 11:35 and 11:51 ET | PASS (slow; see risks) |
| Hosted dashboard renders all three views | /review, /review/family, /review/owner and /api/health return 200; Playwright on the hosted site 33/34 | PASS |
| Hosted keyboard drawer test | needs a fixture trade that does not exist in live data | FAIL (known, test unchanged) |
| Dashboard loaders run under the read-only web role | each loader run as `anchorline_web` against production | PASS |
| Next report scheduled 17 Dec 08:45 ET (13:45 UTC) and accepted on time | dashboard and SQL show the schedule; acceptance happens tomorrow | PENDING PRODUCTION VERIFICATION |
| A real order, fill, exit and learning update | 0 orders: no candidate has passed every check yet | PENDING PRODUCTION VERIFICATION |
| Independent checker (risk-compliance-checker, read-only) | 1 high and 2 medium defects found; all three fixed with tests | PASS after fix |

## Production incident during this release

The first deploy (4102f36) returned a server error on /review. The new query read `outbox.dedupe_key`, which the read-only role is not allowed to read (by design). The query was rewritten through `report_id` (no grant was widened) and redeployed within about 10 minutes. Stuck pooler connections were terminated, and the web role's connection limit was raised from 5 to 10. Local tests did not catch this because PGlite runs as superuser; a role-scoped test would have.
