// shortcut: host allowlist stands in for DNS/private-network checks (edge runtime has no portable resolver); upgrade if hosts are added.
export const ALLOWED_HOSTS = ["www.sec.gov", "sec.gov", "www.benzinga.com", "benzinga.com", "www.businesswire.com", "www.prnewswire.com", "www.globenewswire.com"];
const WALL = /(log ?in to (continue|read)|subscribe to (continue|read)|create a free account to|this content is for subscribers|access denied|request rate threshold exceeded)/i;

export function canonicalUrl(u: string): string {
  const url = new URL(u);
  url.hash = ""; url.search = "";
  url.hostname = url.hostname.toLowerCase();
  return url.toString().replace(/\/$/, "");
}

export function htmlToText(html: string): string {
  return decodeEntities(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")).normalize("NFKC")
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'").replace(/[\u201C\u201D\u201E\u2033]/g, '"').replace(/[\u00A0\u2007\u202F]/g, " ").replace(/\s+/g, " ").trim();
}
/** Named and numeric HTML entities; financially meaningful characters ($, %, -, digits) are preserved. */
export function decodeEntities(s: string): string {
  const named: Record<string, string> = { nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "–", mdash: "—", hellip: "…", dollar: "$", percnt: "%", euro: "€", pound: "£", reg: "®", trade: "™", copy: "©" };
  return s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m);
}
const norm = (s: string) => htmlToText(s).toLowerCase().replace(/[^a-z0-9$%. ]/g, " ").replace(/\s+/g, " ").trim();

export interface LinkCheck { ok: boolean; status: number | null; reason: string; finalUrl: string; }

/** Public HTTPS, allowlisted at every redirect hop, bounded read, visible without login, cited fact present. */
export async function verifyLink(url: string, quote: string, userAgent: string, fetchImpl: typeof fetch = fetch): Promise<LinkCheck> {
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    let u: URL;
    try { u = new URL(cur); } catch { return { ok: false, status: null, reason: "bad_url", finalUrl: cur }; }
    if (u.protocol !== "https:" || !ALLOWED_HOSTS.includes(u.hostname) || (u.port && u.port !== "443")) return { ok: false, status: null, reason: "host_not_allowed", finalUrl: cur };
    let res: Response;
    try { res = await fetchImpl(cur, { redirect: "manual", headers: { "user-agent": userAgent, accept: "text/html,application/xhtml+xml" }, signal: AbortSignal.timeout(12000) }); }
    catch (e: any) { return { ok: false, status: null, reason: `fetch_failed:${e?.name ?? "error"}`, finalUrl: cur }; }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { cur = new URL(res.headers.get("location")!, cur).toString(); continue; }
    if (res.status !== 200) return { ok: false, status: res.status, reason: "http_status", finalUrl: cur };
    const reader = res.body?.getReader();
    let body = "", bytes = 0;
    if (reader) { while (bytes < 2_000_000) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; body += new TextDecoder().decode(value, { stream: true }); } reader.cancel().catch(() => {}); }
    if (WALL.test(body.slice(0, 200_000)) && !norm(body).includes(norm(quote).slice(0, 80))) return { ok: false, status: 200, reason: "login_or_paywall", finalUrl: cur };
    const q = norm(quote);
    const probe = q.length > 90 ? q.slice(0, 90) : q;
    if (probe.length < 8 || !norm(body).includes(probe)) return { ok: false, status: 200, reason: "quote_not_visible", finalUrl: cur };
    return { ok: true, status: 200, reason: "ok", finalUrl: cur };
  }
  return { ok: false, status: null, reason: "too_many_redirects", finalUrl: cur };
}
