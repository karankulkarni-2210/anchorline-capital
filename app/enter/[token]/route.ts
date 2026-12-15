import { NextResponse } from "next/server";
import { verifyGrant, COOKIE_NAME } from "../../../src/web/auth.ts";
import { PRIVATE_HEADERS } from "../../../src/web/http.ts";

// Private access links are path tokens signed with SESSION_SECRET (never a role in a query string).
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const g = verifyGrant(token);
  if (!g) return new NextResponse("Link invalid or expired.", { status: 401, headers: PRIVATE_HEADERS });
  const res = NextResponse.redirect(new URL(`/${g.role}`, req.url), { status: 303, headers: PRIVATE_HEADERS });
  res.cookies.set(COOKIE_NAME, token, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: Math.max(60, Math.floor(g.exp - Date.now() / 1000)) });
  return res;
}
