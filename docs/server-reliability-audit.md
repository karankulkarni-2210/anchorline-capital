# Server reliability audit (V4)
**Digest 872251051 (16 Dec ~13:25–13:27 ET = 18:25–18:27 UTC):** the digest is Next.js's hash of a server-render error. Vercel Hobby keeps runtime logs 30 minutes, so the original log line was no longer retrievable when inspected. At the time, logs on the same deployment showed `CONNECT_TIMEOUT` to the Supabase pooler (port 6543) during render, and the render path had no retry, no fallback and no error boundary, so one failed connection threw. Root cause recorded as *probable, not proven by the original line*. SEC timeouts cannot reach rendering: the web app makes no provider calls (only read-only SQL); the SEC timeout was a worker incident shown as data.
Fixes (V3, kept): read retry on transient connection errors (`src/web/db.ts`), last-good snapshot served marked degraded (`src/web/cache.ts`), per-page `Unavailable` state, `app/error.tsx` + `global-error.tsx`, API 503 JSON. V4 adds one structured log line per failed load: corr, view, component, dependency, category, code, duration, recovery, revision — no messages or connection details (`diag`, tested for leaks).

| Route/view | Condition | Expected | Observed | Status |
|---|---|---|---|---|
| desk/family/owner | normal, empty DB ×20 each | loads, no NaN, no secrets | 60/60 | PASS |
| all | 1 in 7 queries fail (CONNECT_TIMEOUT) | retry absorbs | 60/60, 0 failures | PASS |
| all | DB down after good load ×10 | last good, degraded + time | 30/30 | PASS |
| all | DB down, no snapshot | fails → Unavailable, no $0 | 3/3 | PASS |
| all | any load | no writes | 0 writes | PASS |
Total 126 isolated loads (`npx vitest run tests/integration/reliability.test.ts`). Refresh never trades, learns, mails or writes (web role is read-only in Postgres too). Production smoke checks after deploy: see independent-verification.md. Not claimed permanent.
