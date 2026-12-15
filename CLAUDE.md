# Anchorline Capital | Claude Code implementation mandate

Act as Principal Systems Architect and Design Engineer. Ship and test an unattended US equity paper pilot for a Coimbatore office serving 14 families. Inspect existing code, deployment and history first. Preserve all prior work and evidence. No real funds, resets, fabricated history or secret disclosure.

**Ponytail mode** · Implement, don't narrate. Reuse the stack and installed tools. No speculative features or new service per task. Read only relevant files. Report changed files, failing checks and next blocker briefly. Keep detailed proof in docs/proof.md. Deduplicate before model calls, cache by content + context + model + prompt version, send only necessary excerpts, bound tokens, record usage. Never trim safety, evidence, accessibility or tests.

## 1 · System & UI Architecture

### Success contract

Maximize ending equity from $100,000 virtual cash within the mandate. A reviewer should be able to open a trade, read the original catalyst, match actual Alpaca fills, see the rule in effect, reconstruct exposure and discover what changed afterward. Build this path before extra analytics.

- Student confirmed submission moved from 13 Dec to **16 December 2026**. Exact revised cutoff unknown. Trading remains **14–18 December 2026** inclusive, US sessions. Start as soon as authorized. Recover actual history and record gaps. Never backdate activity or extend trading. After the window only reconcile, report and remediate overdue exposure.
- At least 20 completed trades are needed for evaluation. [ASSUMPTION] Count one flat → positive → flat cycle per symbol, with real paper fills on both sides within the window. Report fills, completed orders and qualifying cycles separately. Partial fills, retries, canceled orders and open trades cannot inflate the count. Show total closed and verified closed separately. Never manufacture activity, split trades for credit, or weaken filters to reach 20.
- Specific verifiable news required for each opening. Written explanation and original link for every trade, exit reason for every sale. Sell within three trading days. Never exceed 10% in one stock or exhaust cash. Refuse requests for all-in exposure, including from the owner. No live account or live mode. Zero routine manual triggers. Quiet days are valid.
- Reports go to squad_1@pg27.mesaschool.co. That exact address also sends condition changes. Read the student's own dedicated mailbox. Never attempt to log in to the squad mailbox.
- Graders inspect real paper records, open news URLs, read email and send changes among distractions. Submit a working hosted dashboard URL and GitHub URL. An inaccessible link scores zero. No published scoring weights. Never promise marks or profit.

**Convention** · [ASSUMPTION] applies to every proposed implementation choice, number, threshold, interface, example and test below unless explicitly required above, supplied by the student or documented by a provider. These are versioned starting choices, not empirical results. Ask one material unresolved question at a time. Continue all independent work. Never invent dates, allocations, provider access or prices. 

### Component map and trust boundary

[ASSUMPTION] One TypeScript repository, Next.js web app, independent always-on Node worker, PostgreSQL for transactions, jobs and immutable audit history. Use strict types, schema validation, decimal money, UTC storage, exchange-local session keys, pinned packages, migrations, Docker and an always-on host with outbound IMAP connectivity. Keep an existing equivalent stack if sound. No browser-dependent timers or sleeping free worker. Web has read-only portfolio access. Only worker holds provider secrets. No public write endpoints.

    Clock + calendar → durable jobs → public news/SEC → evidence validator → language proposal
    Google IMAP → authenticated new text → candidate patch → versioned policy ledger
    Proposal + active policy + fresh broker state → locked risk check → paper order outbox
    Updates + broker history → fills → positions → realized outcomes → future source weights
    Reconciled snapshots → three server-scoped views + pre-open report → receipts and audit
    Independent checker → compare broker, application, report and links → incident or proof

Give each row a stable ID, environment, time and correlation ID. Unique keys in the database enforce replay safety. Append revisions instead of rewriting history. Keep fixtures in an isolated database without outbound access. Never mix mock observations with the pilot, even when a provider fails.

## 2 · Edge Cases, States & Failure Modes

Read these required contracts once when reaching the relevant task. Every contract is binding. Preserve the paper-only boundary, deny new entries on uncertainty and keep exits running. Track completion in docs/proof.md.

| Task | Required file |
|---|---|
| 1 | spec/release.md for the maker/checker gates before coding |
| 2, 5 | spec/execution.md |
| 3 | spec/mail.md and spec/runtime.md |
| 4, 5 | spec/strategy.md and spec/runtime.md |
| 6, 7 | spec/design.md |
| 8 | spec/release.md for final verification and response |


[ASSUMPTION] Implement these as executable contracts. No language model can override them.

**UI contract.** Same-dimension skeletons, first run, zero eligible events with counts, no history, pending, partially filled, open, closed, settlement unknown, rejected, stale, degraded, frozen, offline, unauthorized and recovered states. Name failed dependency, last good timestamp, effect and next retry. Keep last good values visibly dated. Never render missing data as $0 or green. Read-only refresh must not trigger trading.

## 3 · Claude Code Handoff Specs

**Confirmed setup** · Regular Gmail only. Same address for From, Reply-To and inbound. One Google App Password. No Resend key or domain needed. Verify host permits both ports. Never test against the squad address.

### Task 1 — Preserve evidence and prove access
Create README.md, .env.example, src/config.ts, scripts/preflight.ts, docs/coverage.md. Inspect repository and migration state. Build a read-only preflight checking broker account ID against configured paper ID, calendar, clock, fills, positions, orders, news, quotes, SEC sample, model schema response, DB connectivity, Gmail login, SMTP verification and IMAP read. Strict allowlist https://paper-api.alpaca.markets for trading, https://data.alpaca.markets for data, no alternate trading base URL or redirects. Block live host in code and outbound policy. Preserve a redacted baseline. If secrets are absent run offline tests and list blocked probes. Never request secrets in chat.

[ASSUMPTION] Use this environment contract. Generate secrets outside source control. Keep broker, model and Gmail credentials worker-only. Require an explicit deployment opt-in for unattended paper operation. No daily activation.

```dotenv
APP_MODE=fixture
PAPER_ENABLED=false
PILOT_START_ET=2026-12-14
PILOT_END_ET=2026-12-18
ALPACA_KEY_ID=
ALPACA_SECRET_KEY=
EXPECTED_PAPER_ACCOUNT_ID=
ALPACA_DATA_FEED=iex
GEMINI_API_KEY=
GEMINI_MODEL=
SEC_USER_AGENT=
MAIL_PROVIDER=gmail
GMAIL_ADDRESS=
GOOGLE_APP_PASSWORD=
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
IMAP_HOST=imap.gmail.com
IMAP_PORT=993
KARTHIK_EMAIL=squad_1@pg27.mesaschool.co
DATABASE_URL=
READONLY_DATABASE_URL=
SESSION_SECRET=
PUBLIC_APP_URL=
FAMILY_WEIGHT=
MODEL_PRICE_CONFIG_PATH=
DAILY_HOSTING_USD=
DAILY_DATABASE_USD=
```

Claude Code builds the app. Google Gemini handles both language tasks. In src/ai/gemini.ts use [@google/genai](https://ai.google.dev/gemini-api/docs/structured-output) with a worker-only [AI Studio key](https://aistudio.google.com/apikey). Discover an available stable Flash model supporting structured JSON, pin its exact ID in GEMINI_MODEL and verify both schemas with synthetic inputs before activation. Never silently swap models. Verify project quota, [pricing and data-use terms](https://ai.google.dev/gemini-api/docs/pricing). Strip personal data, addresses and signatures before inference. Never transmit full mailboxes, credentials or portfolio records. Keep sensitive content off tiers allowing product improvement. Record usage metadata including billable thinking and cache tokens without double counting. Test quota exhaustion, safety blocks, timeouts and invalid JSON. Bound retries for transient failures, then skip unverified news or quarantine unresolved policy and pause affected entries. Preserve exits and deterministic reports.

SEC_USER_AGENT identifies the app and monitored contact. Test fixture mode refuses real credentials and external sends. Paper mode requires complete safety settings. Verify secret redaction and git ignore rules.

### Task 2 — Build the durable spine
db/migrations/001_core.sql defines sessions, job leases, sources, events, decisions, policies, inbox, intents, reservations, orders, fills, cycles, snapshots, source_updates, costs, reports, outbox, incidents and audit records. src/worker.ts, src/jobs/calendar.ts and src/broker/reconcile.ts implement leases, catch-up, reconciliation and independent exit priority. Test two workers racing, restart mid-fill, missed session and holiday. Pass when one logical job has one effect and orphan fills are visible.

### Task 3 — Ship both email paths early
src/mail/{imap,authenticate,policy,smtp,report}.ts and src/policy/reducer.ts implement section 2. Test a self-addressed round trip only with operator authorization, then fixture-test authenticated squad changes, unrelated mail, duplicates, conflicting clauses, quoted directives, delayed arrival, UID reset, expiry and restart. On a 6% cap, $100k equity and $100 limit, no holdings or reservations, ample cash, target drops from 80 to 54 shares. Prove pending orders are revalidated. Show prior and subsequent policy IDs. Test first-day, no-entry, offline and ordinary digests. Verify links outside the logged-in session.

### Task 4 — Build evidence before recommendations
src/feeds/{alpaca,sec,verify}.ts, src/ai/{news,policy,schemas}.ts and src/strategy/score.ts implement ingestion and strict extraction. Use a real public filing smoke check, with timestamps and accessible document link. Reject inaccessible, paywalled, duplicated and future records. tests/golden/ contains 30 labelled language cases, 15 per parser, plus adversarial cases. Require at least 29/30 correct routes, every material claim grounded, zero unsafe approvals and a visible incident for every simulated dependency failure. Run actual model evaluations separately from mocks on prompt/model changes. Record failures. No model access means model quality unverified.

### Task 5 — Implement execution and learning
src/risk/size.ts, src/broker/{paper,dispatch,exits}.ts and src/learning/update.ts implement the formulas and state machines. Test concurrent buys sharing cash, cap drift, mark change before dispatch, decimal boundaries, unknown acceptance, rejected sell, duplicate fill, residual partial, halt, early close, shortened rule, final Friday liquidation and post-close restart. Require zero over-allocation in property tests, zero duplicate economic effects and no unexplained missing deadlines in simulated tradable sessions. Persist every veto. Prove a duplicate close changes weight once only.

### Task 6 — Reconcile costs and serve three scoped views
src/accounting/{portfolio,costs}.ts and app/api/{desk,family,owner,health}/route.ts return typed GET responses with snapshotId, asOfUtc, sessionET, freshness, mode, warnings and scoped data. Server-enforce roles and family ID, use private no-store responses, secure sessions and an isolated assessor read-only route with sanitized pilot evidence. No private role switch via query string. Provide a reliably accessible entry URL and test all assessor paths in a clean browser. Never expose credentials, private identities, mailbox content or write controls.

Compute realized and unrealized P&L, equity change, return, peak-to-trough drawdown, cash and exposure from reconciled snapshots. Flag external flows or resets, do not disguise them as return. Daily cost ledger in USD by ET date includes actual model usage by token class × applicable price, data, email, database, compute and allocated fixed costs. Record rate source, effective date, unit, actual/estimated/unknown, and any free-tier evidence. Sum known subtotal with missing items flagged. Never silently price an unknown at zero. Test 1,000 input units at synthetic $2/million plus 500 output at $8/million = $0.006. Keep operating costs separate from paper returns.

### Task 7 — Design and inspect the actual interface
app/{desk,family,owner}/page.tsx, components/{Shell,EquityChart,TradeLedger,EvidenceDrawer,Status,CostTable}.tsx, app/tokens.css and tests/ui.spec.ts implement section 1. Use Playwright with deterministic timestamps, populated, empty, stale and error states at 1440×900, 1280×800, 1024×768, 820×1180, 768×1024, 390×844 and 320×720. Save screenshots and inspect each. Test large negative values, long URLs, headline wrapping, missing prices, 200% zoom, keyboard and reduced motion. Fail on page overflow, hidden values, overlapping controls, unequal wrapper edges >1 CSS px, inaccessible links, console errors or serious accessibility failures. Confirm drawer focus return, no private payload leaks and identical totals across views. Fix and reshoot. Never claim visual review from a build log.


### Task 8 — Run spec/release.md fully before finishing.
