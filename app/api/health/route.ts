import { webDb } from "../../../src/web/db.ts";
import { json } from "../../../src/web/http.ts";
import { healthView } from "../../../src/web/views.ts";
export const dynamic = "force-dynamic";
// Public, sanitized: heartbeats and counts only. No identities, mail or account data.
export async function GET() {
  const db = webDb();
  if (!db) return json({ ok: false, error: "database not configured" }, 503);
  try { return json({ ok: true, servedAtUtc: new Date().toISOString(), ...(await healthView(db)) }); }
  catch { return json({ ok: false, error: "database unavailable" }, 503); }
}
