import "server-only";
import { session, type Role } from "./auth.ts";
import { Shell } from "../../components/Shell.tsx";

/** Server-enforced role check. Unauthorized visitors get an explicit state, never data. */
export async function guard(role: Role): Promise<React.ReactNode | null> {
  let s = null;
  try { s = await session(); } catch { s = null; }
  if (s?.role === role) return null;
  return <Shell active={role} base="" audience="private" asOfUtc={null} sessionET={null}><section className="banner warn" role="alert"><h2>Private view</h2><p>This page needs a private access link. The read-only assessor view is at <a href="/review">/review</a>.</p></section></Shell>;
}
