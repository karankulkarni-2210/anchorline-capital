import type { Alpaca } from "../broker/paper.ts";
import { canonicalUrl, htmlToText } from "./verify.ts";

export interface RawEvent { kind: "news" | "sec"; externalId: string; sourceId: string; distributor: string | null; url: string; title: string; symbols: string[]; text: string; publishedAt: Date; raw: unknown; }

/** Alpaca News, newest first: a backlog never starves today's stories (ascending order sat on 15 Dec news all morning on 16 Dec).
 *  shortcut: stories older than the newest maxPages*50 since `since` are skipped when a burst exceeds that; raise maxPages if bursts grow. */
/** Origin of a story: an issuer press-release wire when the article lives there, else the publisher Alpaca names. */
const WIRES: Record<string, string> = { "www.prnewswire.com": "wire:prnewswire", "www.globenewswire.com": "wire:globenewswire", "www.businesswire.com": "wire:businesswire" };
export function originOf(url: string, source: unknown): string {
  let host = ""; try { host = new URL(url).hostname; } catch { /* unparsable URL keeps the publisher id */ }
  return WIRES[host] ?? `alpaca:${String(source || "unknown").toLowerCase()}`;
}

export async function fetchNews(broker: Alpaca, since: Date, maxPages = 3): Promise<RawEvent[]> {
  const out: RawEvent[] = [];
  let token: string | null = null;
  for (let p = 0; p < maxPages; p++) {
    const q: Record<string, string> = { start: since.toISOString(), sort: "desc", limit: "50", include_content: "true", exclude_contentless: "true" };
    if (token) q.page_token = token;
    const r = await broker.news(q);
    for (const n of r.news ?? []) {
      if (!n.url) continue;
      out.push({ kind: "news", externalId: String(n.id), sourceId: originOf(n.url, n.source), distributor: "alpaca", url: n.url, title: n.headline, symbols: n.symbols ?? [], text: htmlToText(`${n.headline}. ${n.summary ?? ""} ${n.content ?? ""}`).slice(0, 12000), publishedAt: new Date(n.created_at), raw: { id: n.id, author: n.author, source: n.source, created_at: n.created_at, updated_at: n.updated_at, symbols: n.symbols } });
    }
    token = r.next_page_token;
    if (!token) break;
  }
  return out;
}
export { canonicalUrl };
