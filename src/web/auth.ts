import "server-only";
import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";

export type Role = "desk" | "family" | "owner";
export interface Grant { role: Role; familyId?: string; exp: number; }
const COOKIE = "al_session";

function key() { const k = process.env.SESSION_SECRET; if (!k || k.length < 24) throw new Error("SESSION_SECRET missing or too short"); return k; }
const b64 = (s: string) => Buffer.from(s).toString("base64url");
export function signGrant(g: Grant): string { const p = b64(JSON.stringify(g)); return `${p}.${createHmac("sha256", key()).update(p).digest("base64url")}`; }
export function verifyGrant(token: string | undefined): Grant | null {
  if (!token) return null;
  const [p, sig] = token.split(".");
  if (!p || !sig) return null;
  const want = createHmac("sha256", key()).update(p).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try { const g = JSON.parse(Buffer.from(p, "base64url").toString()) as Grant; return g.exp > Date.now() / 1000 && ["desk", "family", "owner"].includes(g.role) ? g : null; } catch { return null; }
}
export async function session(): Promise<Grant | null> { return verifyGrant((await cookies()).get(COOKIE)?.value); }
export const COOKIE_NAME = COOKIE;
