import { session } from "../../../src/web/auth.ts";
import { webDb } from "../../../src/web/db.ts";
import { json } from "../../../src/web/http.ts";
import { ownerView } from "../../../src/web/views.ts";
export const dynamic = "force-dynamic";

export async function GET() {
  const s = await session();
  if (!s || s.role !== "owner") return json({ error: "unauthorized" }, 401);
  const db = webDb();
  if (!db) return json({ error: "database not configured" }, 503);
  try { return json(await ownerView(db)); } catch (e: any) { return json({ error: "database unavailable", code: String(e?.code ?? "error").slice(0, 40), retry: true }, 503); }
}
