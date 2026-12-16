# Anchorline runbook: local worker

The pilot runs from this Mac. The worker must be running from **before 08:45 ET (19:15 IST) on Wed 16 Dec** until after the close at **16:00 ET (02:30 IST) on Fri 18 Dec**. The window nominally runs to Sun 20 Dec, but Sat and Sun have no market sessions.

## Start
```bash
npm run worker
```
- The worker runs a fast tick every 60 s: calendar, reconcile, exits, mail, policy, reports, outbox and costs. It also runs a news tick every 60 s, but that one only does work from 90 min before the open until the entry cutoff.
- It prints one line per tick in ET and IST. The same lines go to `logs/worker-YYYY-MM-DD.log`, with secrets scrubbed.
- It calls `caffeinate -is` for as long as it runs. **Keep the Mac plugged in with the lid open**: closing the lid still sleeps it.
- Ctrl-C finishes the current tick and then stops. Restarting is safe: leases and once-only job keys stop duplicate effects, a missed report is labelled late, and a missed session raises an incident instead of being backfilled.

## Switches (in `.env.worker`, set with `npm run setup:env -- --set KEY=value`)
| Key | Effect |
|---|---|
| `APP_MODE=paper` | The worker may connect to providers. Without it the worker refuses to start. |
| `PAPER_ENABLED=true` | **The opt-in for new paper entries.** With `false`, exits, reconciliation, mail, policy changes and reports all still run, but no new buys are placed. |
| `GEMINI_MODEL` | Pinned by the preflight. Never change it without re-running `npm run preflight`. |

Restart the worker after changing a switch.

## Before each session
1. `npm run preflight`: every line must be PASS.
2. The `logs/` file must show a `fast` line within the last 2 minutes.
3. The dashboard health check at http://127.0.0.1:3100/api/health must not show the worker as stale.

## If something breaks
- **Broker, news, SEC or model down:** an incident opens with the dependency, its effect and the next retry. New entries freeze; exits keep retrying every minute. Do nothing manually.
- **Worker stopped:** run `npm run worker` again.
- **Mac slept:** the heartbeat goes stale and entries freeze until a fresh reconcile. Exits resume on the next tick.
- **Never** place, cancel or edit orders in the Alpaca dashboard during the window: the system treats them as orphan fills and records them.

## Dashboard (local, read-only)

`npm run web:build` builds and serves http://127.0.0.1:3100/review. The web process gets only the read-only database URL,
session secret, public URL and pilot dates (scripts/web.ts); broker, model and Gmail secrets stay in the worker.
