# V3 hardening report — 16 Dec 2026 (ET)

Statuses: PASS · FAIL · BLOCKED · UNVERIFIED · PENDING NATURAL PRODUCTION EVENT. Commits 9bd0d6a, 07699a4. Production: Alpaca **paper** only; no synthetic orders; no rule changed.

## A. Queue starvation — PASS
- Cause: intake was newest-published first (limit 120) and the model budget is 4 calls per pass, so fresh arrivals kept taking every slot.
- Fix (`src/strategy/pipeline.ts`): intake is the union of the 60 newest and 60 longest-waiting pending stories. Model slots alternate between the longest-waiting and the newest (`fairOrder`). Cheap checks stop at 35 s and the model phase at 80 s, inside the 180 s lease.
- Proof: `tests/integration/pilot.test.ts` "sustained fresh arrivals never starve…" injects 6 fresh stories a pass against 4 slots. It **fails on the old code** (old stories still waiting after 8 passes) and passes on the new code.
- Production: the queue held 143 stories at 12:10 ET (oldest about 65 min) and 0 at 12:27 ET. Every story has a recorded reason (funnel residual 0).
- Not built: a separate per-class queue or metrics store. The existing funnel panel shows queue depth and oldest age.

## B. Evidence integrity — PASS (tests) / PASS (production sample)
- `src/feeds/evidence.ts` retrieves the original document **before** the model runs:
  - allowlisted HTTPS hosts only, with every redirect hop re-checked;
  - rejects homepage, category, listing, search and SEC non-document URLs, whether reached directly, through a redirect or through the page's canonical link;
  - rejects soft 404s, consent walls and login walls, and pages that do not name the issuer;
  - decodes named and numeric HTML entities; removes navigation, headers and footers.
- Each verification attempt is stored in `evidence_documents` (migration 005, append-only) with a content hash and numbered passages.
- Model contract `news-v2`: the model reads passages and cites `passageIds`. `newsRoute` vetoes any unknown passage ID and any quote not inside the cited passages. The quote shown on the desk and stored in decision evidence is cut from the document's own passages.
- Fault tests (`tests/unit/evidence.test.ts`, 10 tests):
  - a category page, a redirect to a category page and a category canonical are each GENERIC LINK;
  - an altered number, million instead of billion, a dropped negation, the wrong issuer and an invented passage ID are each vetoed;
  - a soft 404 and a consent wall are UNAVAILABLE.
- Production after restart: the Business Wire category page `/newsroom/industry/technology/semiconductor` was labelled GENERIC LINK and never sent to the model. Two PR Newswire releases were verified (11 passages each). GlobeNewswire returned HTTP 403 and was labelled UNAVAILABLE.
- **Known limit:** GlobeNewswire blocks this fetcher, so those stories cannot enter (fail-closed). No fix that weakens verification was made.

## C. Learning loop — PASS (deterministic)
`tests/unit/learning-sequence.test.ts` uses the production formula `clamp(0.65, 1.15, 2(W+3)/(W+L+6))`:

| After | Weight | Base-90 candidate | Decision |
|---|---|---|---|
| start | 1.0000 | 90.0 | enter |
| loss | 0.8571 | 77.1 | enter |
| loss | 0.7500 | 67.5 | skip |
| win | 0.8889 | 80.0 | enter |

The shadow (frozen weight 1) never moves. The existing integration test shows a duplicate close changes the weight only once. Production learning is PENDING NATURAL PRODUCTION EVENT (no closed cycle yet).

## D. Execution path — PASS (fixture) / PENDING NATURAL PRODUCTION EVENT
The integration suite covers the path from verified catalyst to sized limit buy, fills, cycle, exit and weight update against a fake broker in an isolated PGlite database. No production order exists yet. None was manufactured.

## E. Dashboard — PASS
- Each AI research row carries an evidence badge. The full reasoning sits in a collapsed "Evidence and model reasoning" section.
- Stories that failed verification say why. The panel heading shows counts by evidence status.
- Checked live at https://anchorline-capital-pi.vercel.app/review: no horizontal overflow and no application error.

## F. Tests and independent check
- 87/87 vitest. tsc is clean.
- Real Gemini golden run on `news-v2`: 30/30 core, 4/4 adversarial, 0 unsafe, 0 invalid, 29,192 tokens over 34 calls (`artifacts/eval/golden-gemini-3.8-flash-2026-12-16T17-30-47-140Z.json`).

The independent checker (risk-compliance-checker) found the defects below.

**Fixed**, each with a test that fails on the pre-fix code:
1. **HIGH:** a fetched but skipped story counted as corroboration, so 65 became 80. Now only a story that passes every evidence check counts.
2. **HIGH:** a 2-character quote passed grounding. The minimum is now 12 characters.
3. **MED:** one-letter tickers (A, T, ON) matched ordinary words. A bare ticker now counts only in exchange or cashtag form, or at 4+ characters; otherwise the company name must appear.
4. **MED:** the cheap-check order was newest-first. It now alternates fairly too.
5. **MED:** a pass could outrun the lease. Retrieval is capped at 15 s in total, model calls stop starting at 50 s, the lease is 240 s and the watchdog fires at 270 s.
6. **LOW (#8):** a model slot was counted before verification. It is now counted only when the model is called.

**Open (low):**
- Only the first ~24k characters (60 passages) of a document are passed to the model, so a fact deep in a long exhibit cannot verify (fails closed).
- A paywall page longer than 1,500 characters is not caught by the wall check. It still has to name the issuer, and the quote must be in it.
- The web role can read fixture rows in `evidence_documents`. They hold public text only, and the pilot views filter env='pilot'.

## G. Items completed on 16–17 Dec (resumed)
- **30-stage isolated E2E — PASS.** `tests/e2e/stages.ts` runs one catalyst through every stage, from authenticated rule mail to learning, and checks the database evidence at each stage:
  - rule mail, policy applied and report sent;
  - original document verified, then passages, model call, grounding, liquidity, spread, score and sizing under the 6% cap;
  - reservation, order, fill, cycle, take-profit exit, close, weight update, audit, and no pilot rows.
  - Results: scripted model 30/30 (in CI). Real Gemini 30/30 with broker, mail and web pages faked (`scripts/e2e-stages.ts` → `artifacts/e2e/stages-gemini-3.8-flash-2026-12-16T18-35-55-995Z.json`).
  - This run found a real gap: the entry decision kept the joined quote but not the passage list. Fixed.
- **10,000 randomized risk scenarios per property — PASS** (`tests/property/risk.test.ts`, seeded):
  - sizing never breaches the 10% or active cap, the cash reserve, or whole shares;
  - concurrent buys sharing cash never go below the reserve;
  - every position at or past its deadline, over cap or past the window has an exit reason;
  - nothing non-material or under 75 enters.
- **Fault matrix — PASS.** 22 injected faults, each covered by a named test:
  - evidence (category link, redirect to category, canonical category, altered number, million vs billion, dropped negation, wrong issuer, invented passage, 2-character quote, one-letter ticker, soft 404, consent wall, off-allowlist redirect);
  - model (truncation, invalid JSON, schema mismatch, rate limit, safety block, outage after billing);
  - broker (unknown acceptance, duplicate and orphan fill, stranded reservation, wide spread, stale quote, rejected sell);
  - mail (forged sender, quoted directive, permanent SMTP failure);
  - runtime (two racing workers, hung tick, database CONNECT_TIMEOUT on the dashboard, SEC timeout).
- **Simulated validation section — PASS.** The desk panel "Evidence & learning check" is labelled "SIMULATED VALIDATION — NO BROKER ORDERS PLACED". It shows the learning sequence computed from the production formula, the 30 E2E stages and the golden result. None of it counts in equity, the ledger or the trade total.
- **Visual QA — PASS except one known item.** Hosted Playwright at 1440×900, 1280×800, 1024×768, 820×1180, 768×1024, 390×844, 320×720 and 200% zoom: 33/34.
  - At 320 px the new label overflowed; fixed and reshot.
  - The remaining failure is the keyboard drawer test, which needs a trade row; there is none in live data yet.
  - The new panels were inspected by eye at 320 and 1440 (`artifacts/screens/v3-*.png`).
- **Known limit:** GlobeNewswire (an allowed wire source) sits behind Akamai bot protection and returns HTTP 403 to every automated client. Those stories show UNAVAILABLE and never enter. Bypassing it would mean impersonating a browser, which was not done.

## H. Verdict
Option 2: hardened, verified in tests, in an isolated real-model run and in a production sample. Trading outcome and learning in production remain PENDING NATURAL PRODUCTION EVENT.
