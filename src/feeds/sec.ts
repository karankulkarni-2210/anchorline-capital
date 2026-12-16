import type { RawEvent } from "./alpaca.ts";
import { htmlToText } from "./verify.ts";
import { sleep } from "../util.ts";

// SEC asks for <= 10 requests/second with a descriptive User-Agent; we stay far below with a shared gap.
let last = 0;
/** One retry after 2 s on a timeout, 429 or 5xx: single slow EDGAR responses opened and closed an incident every ~30 min on 16 Dec. */
export async function secGet(url: string, ua: string, fetchImpl: typeof fetch, attempt = 0): Promise<Response> {
  const wait = last + 250 - Date.now(); if (wait > 0) await sleep(wait); last = Date.now();
  let r: Response;
  try { r = await fetchImpl(url, { headers: { "user-agent": ua, accept: "*/*" }, redirect: "error", signal: AbortSignal.timeout(12000) }); }
  catch (e: any) {
    if (attempt === 0 && /Timeout|Abort/i.test(e?.name ?? "")) { await sleep(2000); return secGet(url, ua, fetchImpl, 1); }
    throw new Error(`SEC EDGAR did not respond within 12 s${attempt ? " (retried once)" : ""}: ${url}`);
  }
  if ((r.status === 429 || r.status >= 500) && attempt === 0) { await sleep(2000); return secGet(url, ua, fetchImpl, 1); }
  if (!r.ok) throw new Error(`SEC ${r.status}${attempt ? " (retried once)" : ""} ${url}`);
  return r;
}

let tickerCache: { at: number; map: Map<number, string> } | null = null;
export async function cikToTicker(ua: string, fetchImpl: typeof fetch = fetch): Promise<Map<number, string>> {
  if (tickerCache && Date.now() - tickerCache.at < 6 * 3600_000) return tickerCache.map;
  const j = await (await secGet("https://www.sec.gov/files/company_tickers.json", ua, fetchImpl)).json();
  const map = new Map<number, string>();
  for (const v of Object.values<any>(j)) if (!map.has(v.cik_str)) map.set(v.cik_str, String(v.ticker).toUpperCase());
  tickerCache = { at: Date.now(), map };
  return map;
}

export interface FilingRef { accession: string; cik: number; company: string; items: string; indexUrl: string; updated: Date; }
export function parseAtom(xml: string): FilingRef[] {
  const out: FilingRef[] = [];
  for (const e of xml.split("<entry>").slice(1)) {
    const title = /<title>([^<]+)<\/title>/.exec(e)?.[1] ?? "";
    const link = /<link[^>]*href="([^"]+)"/.exec(e)?.[1];
    const acc = /accession-number=([\d-]+)/.exec(e)?.[1];
    const cik = /\((\d{10})\)/.exec(title)?.[1];
    if (!link || !acc || !cik || !/^8-K /.test(title)) continue;
    out.push({ accession: acc, cik: Number(cik), company: title.replace(/^8-K - /, "").replace(/\s*\(\d{10}\).*$/, ""), items: (/<summary[^>]*>([\s\S]*?)<\/summary>/.exec(e)?.[1] ?? "").replace(/&lt;[^&]*&gt;/g, " ").replace(/\s+/g, " "), indexUrl: link, updated: new Date(/<updated>([^<]+)<\/updated>/.exec(e)?.[1] ?? 0) });
  }
  return out;
}

const RELEVANT = /Item (2\.02|7\.01|8\.01|1\.01)/;
/** Recent 8-K filings mapped to tickers; text from the primary exhibit (press release) when present. */
export async function fetchSecEvents(ua: string, maxDocs: number, seen: (accession: string) => Promise<boolean>, fetchImpl: typeof fetch = fetch): Promise<RawEvent[]> {
  const xml = await (await secGet("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&count=40&output=atom", ua, fetchImpl)).text();
  const tickers = await cikToTicker(ua, fetchImpl);
  const out: RawEvent[] = [];
  for (const f of parseAtom(xml)) {
    if (out.length >= maxDocs) break;
    const ticker = tickers.get(f.cik);
    if (!ticker || !RELEVANT.test(f.items) || (await seen(f.accession))) continue;
    const idx = await (await secGet(f.indexUrl, ua, fetchImpl)).text();
    const docs = [...idx.matchAll(/<a href="(\/Archives\/edgar\/data\/[^"]+\.htm)"/gi)].map((m) => m[1]).filter((h) => !h.includes("-index"));
    const doc = docs.find((h) => /ex99|ex-99|exhibit99|dex99/i.test(h)) ?? docs[0];
    if (!doc) continue;
    const url = "https://www.sec.gov" + doc.replace(/^\/ix\?doc=/, "");
    const html = await (await secGet(url, ua, fetchImpl)).text();
    out.push({ kind: "sec", externalId: f.accession, sourceId: "sec:edgar", distributor: null, url, title: `${f.company} 8-K: ${f.items.slice(0, 160)}`, symbols: [ticker], text: htmlToText(html.slice(0, 600_000)).slice(0, 12000), publishedAt: f.updated, raw: { accession: f.accession, cik: f.cik, items: f.items, index: f.indexUrl } });
  }
  return out;
}
