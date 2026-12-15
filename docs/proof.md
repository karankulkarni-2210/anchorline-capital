# Anchorline Capital · proof log

Append-only record of decisions, changes and evidence. Newest entries at the bottom of each section.

## Condition changes

### 2026-12-15 · Pilot window revised to 16–20 Dec 2026
- **Source:** the student, in the build chat, 15 Dec 2026 (~16:30 IST). Supersedes CLAUDE.md "Trading remains 14–18 December 2026". CLAUDE.md is left unedited as the original mandate.
- **New window:** `PILOT_START_ET=2026-12-16`, `PILOT_END_ET=2026-12-20`.
- **Tradable sessions:** Wed 16, Thu 17, Fri 18 Dec. Sat 19 and Sun 20 have no US session. Sessions come only from the Alpaca calendar, never extrapolated.
- **Effects:**
  - The first pre-open report is due Wed 16 Dec at 08:45 ET (19:15 IST).
  - Entries start no earlier than the 16 Dec session.
  - Every position must be flat by the end of Fri 18 Dec, with liquidation starting at 15:00 ET. Anything still open on Mon 21 is post-window remediation only, with no new entries.
  - 14 and 15 Dec are outside the window. They are not counted as missed sessions and no reports are owed for them.
- **Unchanged:** at least 20 qualifying cycles, the 10% cap, the three-session hold, the cash floor and the news-evidence rules. Twenty cycles in three sessions may not be reachable at the existing filters. Filters are not loosened to reach 20.
- **Changed in code:** the defaults in `src/config.ts`, `src/web/views.ts` and `.env.example`. Test fixtures pin their own 14–18 calendar in `tests/fakes.ts`, because they test mechanics, not the live window. `tests/unit/window.test.ts` proves the new window: sessions 16/17/18, Friday deadline, report at 13:45Z.
- **Submission date:** confirmed by the student on 15 Dec 2026 as still **16 Dec 2026**, which is the first trading day. The exact cutoff time is unknown. Consequences:
  - The hosted dashboard URL and the GitHub URL must be live before the 16 Dec session, so the safe target is 15 Dec.
  - At submission time the dashboard may show a first-run state or the first session in progress. It must render honestly, with no trades shown as "none yet" and never as $0 or as history.
  - The grading records keep growing through Fri 18 Dec. The URLs must stay stable and keep updating after submission. Never backdate activity or extend trading.

## Engineering personas (maker / checker)
Added 15 Dec 2026 from the student's persona brief. They live as Claude Code subagents in `.claude/agents/`.

| Persona | Role | Write access | Owns |
|---|---|---|---|
| `system-design-engineer` | maker | yes | worker spine, schema, accounting, the three views and UI states |
| `integrations-telemetry-engineer` | maker | yes | Alpaca, SEC and news, Gemini, Gmail IMAP and SMTP, heartbeats, incidents, cost ledger, preflight |
| `risk-compliance-checker` | checker | read-only | paper-only, news evidence, 3-day exit, 10% cap, cash floor, all-in refusal, source learning, authenticated rule changes |
| `qa-adversarial-tester` | checker | read-only | quiet days, exits, caps, cash, weights, email flows, outages, races, UI states, privacy, injection |

Checkers report PASS/FAIL/BLOCKED with evidence and the failing test to add. Makers fix, add the test and rerun. Whether an independent review actually ran is recorded separately here. As of this entry, no checker pass has run yet.

Brief items **not** adopted, with reasons:
- **Outbound email via Resend:** conflicts with the confirmed setup ("Regular Gmail only… No Resend key or domain needed") and with the free-only constraint. Resend's free tier only delivers to arbitrary recipients from a verified domain. Outbound stays on Gmail SMTP 465 with the same App Password. Reversible if the student decides otherwise.
- **The brief's "submission listed as 13 Dec":** superseded. The student confirmed 16 Dec (see above).
- **Builder profile:** left as [UNSPECIFIED IN BRIEF]. No seniority or firm framing invented.

## Known deviations
- **Worker host:** a Supabase Edge Function driven by pg_cron, instead of an always-on Node worker. Reason: everything must be free-tier. The 150 s wall-time and 2 s CPU-per-request limits apply.
- **Route loading skeleton removed:** with Next 15.5.29, a route `loading.tsx` blocked client-side navigation (header links and the drawer deep link never committed). Pages are server-rendered from a single read-only query set (~30 ms locally).
- **Design kit vs spec:** design-frontend-pro targets marketing sites (heroes, photographs). `spec/design.md` governs this dashboard. From the kit we use only the tokens, equal edges, interaction states, reduced motion and multi-width inspection.

## Test-expectation corrections (code was not changed to force a pass)
- **Integration "late report" case:** the test originally expected a backfilled report for an already-closed session. The spec forbids backfill. The code records `report_missed:<date>` instead, and the expectation was corrected.
