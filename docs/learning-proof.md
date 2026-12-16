# Learning proof (V4)
Formula (src/learning/update.ts): w = clamp(0.65, 1.15, 2(W+3)/(W+L+6)). Independent arithmetic (exact fractions):
| Step | W,L | w exact | w | Score (base 90) | ≥75 |
|---|---|---|---|---|---|
| start | 0,0 | 6/6 | 1.0000 | 90 | pass |
| loss | 0,1 | 6/7 | 0.857142857… | 77.142857… | pass |
| loss | 0,2 | 6/8 | 0.7500 | 67.50 | fail |
| win | 1,2 | 8/9 | 0.888888… | 80.00 | pass |
Test: `npx vitest run tests/unit/learning-sequence.test.ts` (pass). The recovery win cannot happen in an integrated run under production rules once a source is below 0.75 (deadlock, see strategy-reachability.md), so the win step is an isolated unit fixture, labelled as such.
Once-only: integration "final Friday liquidation…closed cycle updates source weight exactly once" and duplicate-close test; partial exits, rejected sells and skipped stories create no outcome (outcome only on a reconciled flat cycle). Production: 0 learning updates (0 closed trades).
