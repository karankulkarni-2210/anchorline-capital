import { session } from "../../../src/web/auth.ts";
import { webDb } from "../../../src/web/db.ts";
import { json } from "../../../src/web/http.ts";
import { familyView } from "../../../src/web/views.ts";
export const dynamic = "force-dynamic";

export async function GET() {
  const s = await session();
  if (!s || s.role !== "family") return json({ error: "unauthorized" }, 401);
  const db = webDb();
  if (!db) return json({ error: "database not configured" }, 503);
  return json(await familyView(db));
}
