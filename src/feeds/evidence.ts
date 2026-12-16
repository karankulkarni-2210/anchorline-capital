import { ALLOWED_HOSTS, decodeEntities, htmlToText } from "./verify.ts";
import { coreName } from "../mail/securities.ts";
import { sha256 } from "../util.ts";

/** Evidence-first: the original document is retrieved and split into numbered passages BEFORE the model runs.
 *  The model cites passage IDs; the quotation shown to people is cut from these passages, never from model text. */
export const EVIDENCE_VERSION = "evidence-v1";
export type EvidenceStatus = "verified_original" | "verified_sec" | "verified_release" | "generic_link" | "content_mismatch" | "unavailable" | "unverified";
export interface Passage { id: string; text: string; start: number }
export interface EvidenceDoc { status: EvidenceStatus; reason: string; discoveryUrl: string; finalUrl: string | null; canonicalUrl: string | null; publisher: string | null; title: string | null; contentHash: string | null; passages: Passage[] }

const WIRE_HOSTS = ["www.prnewswire.com", "www.globenewswire.com", "www.businesswire.com"];
const CATEGORY = new Set(["newsroom", "industry", "industries", "category", "categories", "tag", "tags", "topic", "topics", "search", "subject", "sector", "sectors", "latest", "all", "news-releases-list", "press-releases", "investors", "investor-relations"]);
const WALL = /(log ?in to (continue|read)|subscribe to (continue|read)|create a free account to|this content is for subscribers|access denied|request rate threshold exceeded|verify you are human|enable cookies to continue)/i;
const SOFT404 = /(page not found|404 error|this page (does not|doesn't) exist|no longer available|has been removed)/i;

/** Why a URL is not a specific document (homepage, category, listing, search), or null when it looks like one. */
export function genericUrl(raw: string): string | null {
  let u: URL; try { u = new URL(raw); } catch { return "bad_url"; }
  if (u.searchParams.has("q") || u.searchParams.has("query") || /\/search/i.test(u.pathname)) return "search_page";
  if (u.hostname.endsWith("sec.gov")) return /\/Archives\/edgar\/data\/\d+\/\d+\//i.test(u.pathname) ? null : "sec_not_a_filing_document";
  const segs = u.pathname.split("/").filter(Boolean);
  if (!segs.length) return "homepage";
  const strong = segs.some((s) => (s.match(/-/g) ?? []).length >= 3 || /\d{5,}/.test(s) || /\.(s?html?|txt|pdf)$/i.test(s));
  if (strong) return null;
  if (segs.some((s) => CATEGORY.has(s.toLowerCase()))) return "category_or_listing";
  return segs.length <= 2 ? "section_page" : null;
}

/** Main article text: <article> or <main> when present, else body; navigation, header and footer removed. */
export function articleText(html: string): string {
  const pick = html.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? html.match(/<main[\s\S]*?<\/main>/i)?.[0] ?? html;
  return htmlToText(pick.replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, " "));
}
const meta = (html: string, re: RegExp) => { const m = html.match(re); return m ? decodeEntities(m[1]).trim() : null; };

/** Stable numbered passages of at most ~400 characters on sentence boundaries, with source offsets. */
export function toPassages(text: string, max = 60): Passage[] {
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
  const out: Passage[] = []; let buf = "", start = 0, pos = 0;
  for (const s of sentences) {
    const at = text.indexOf(s, pos); pos = at + s.length;
    if (buf && buf.length + s.length + 1 > 400) { out.push({ id: `P${String(out.length + 1).padStart(3, "0")}`, text: buf, start }); buf = ""; }
    if (!buf) start = at;
    buf = buf ? `${buf} ${s}` : s;
    if (out.length >= max) break;
  }
  if (buf && out.length < max) out.push({ id: `P${String(out.length + 1).padStart(3, "0")}`, text: buf, start });
  return out;
}

const fail = (discoveryUrl: string, status: EvidenceStatus, reason: string, finalUrl: string | null = null): EvidenceDoc =>
  ({ status, reason, discoveryUrl, finalUrl, canonicalUrl: null, publisher: finalUrl ? new URL(finalUrl).hostname : null, title: null, contentHash: null, passages: [] });

/** Retrieve and verify the original document behind a discovered story. Public HTTPS on allowlisted hosts only, every
 *  redirect re-checked, bounded read, no cookies. Never guesses a URL. */
export async function resolveOriginal(url: string, symbol: string, issuerName: string | null, ua: string, fetchImpl: typeof fetch = fetch): Promise<EvidenceDoc> {
  const g0 = genericUrl(url); if (g0) return fail(url, "generic_link", g0, url);
  let cur = url;
  const budget = AbortSignal.timeout(15_000); // whole retrieval, all hops and the body read
  for (let hop = 0; hop < 4; hop++) {
    let u: URL; try { u = new URL(cur); } catch { return fail(url, "unavailable", "bad_url"); }
    if (u.protocol !== "https:" || !ALLOWED_HOSTS.includes(u.hostname) || (u.port && u.port !== "443")) return fail(url, "unverified", "host_not_allowed", cur);
    let res: Response;
    try { res = await fetchImpl(cur, { redirect: "manual", headers: { "user-agent": ua, accept: "text/html,application/xhtml+xml" }, signal: budget }); }
    catch (e: any) { return fail(url, "unavailable", `fetch_failed:${e?.name ?? "error"}`, cur); }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      cur = new URL(res.headers.get("location")!, cur).toString();
      const g = genericUrl(cur); if (g) return fail(url, "generic_link", `redirect_to_${g}`, cur);
      continue;
    }
    if (res.status !== 200) return fail(url, "unavailable", `http_${res.status}`, cur);
    const reader = res.body?.getReader(); let html = "", bytes = 0;
    try { if (reader) { const dec = new TextDecoder(); while (bytes < 2_000_000) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; html += dec.decode(value, { stream: true }); } reader.cancel().catch(() => {}); } }
    catch (e: any) { return fail(url, "unavailable", `read_failed:${e?.name ?? "error"}`, cur); }
    const canonical = meta(html, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ?? meta(html, /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i);
    if (canonical) { const g = genericUrl(new URL(canonical, cur).toString()); if (g) return fail(url, "generic_link", `canonical_${g}`, cur); }
    const text = articleText(html);
    if (WALL.test(text.slice(0, 5000)) && text.length < 1500) return fail(url, "unavailable", "consent_or_login_wall", cur);
    if (SOFT404.test(text.slice(0, 600)) || text.length < 40) return fail(url, "unavailable", "soft_404_or_empty", cur);
    const lower = ` ${text.toLowerCase().replace(/[^a-z0-9 ]/g, " ")} `;
    const core = issuerName ? coreName(issuerName) : "";
    // A bare ticker counts only in exchange or cashtag form (A, T, ON, NOW are ordinary words); otherwise the company name.
    const sym = symbol.replace(".", "\\.");
    const named = new RegExp(`(\\b(NYSE|NASDAQ|Nasdaq|NYSE American|Cboe|OTC)\\s*[:\\-]\\s*${sym}\\b|\\$${sym}\\b)`).test(text)
      || (symbol.length >= 4 && new RegExp(`\\b${sym}\\b`).test(text)) || (core.length >= 3 && lower.includes(` ${core} `));
    if (!named) return { ...fail(url, "content_mismatch", "issuer_not_named_in_document", cur), canonicalUrl: canonical };
    const host = new URL(cur).hostname;
    const status: EvidenceStatus = host.endsWith("sec.gov") ? "verified_sec" : WIRE_HOSTS.includes(host) ? "verified_release" : "verified_original";
    return { status, reason: "ok", discoveryUrl: url, finalUrl: cur, canonicalUrl: canonical, publisher: host, title: meta(html, /<title[^>]*>([^<]{1,300})<\/title>/i),
      contentHash: await sha256(text), passages: toPassages(text) };
  }
  return fail(url, "unavailable", "too_many_redirects", cur);
}
