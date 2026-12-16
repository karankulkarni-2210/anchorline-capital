import { assertAllowedBrokerUrl, DATA_BASE, PAPER_TRADING_BASE } from "../config.ts";

export class BrokerError extends Error {
  constructor(msg: string, public status: number | null, public uncertain: boolean) { super(msg); }
}

export interface Alpaca {
  account(): Promise<any>;
  clock(): Promise<any>;
  calendar(start: string, end: string): Promise<any[]>;
  positions(): Promise<any[]>;
  orders(q: Record<string, string>): Promise<any[]>;
  orderByClientId(id: string): Promise<any | null>;
  submitOrder(o: Record<string, unknown>): Promise<any>;
  cancelOrder(id: string): Promise<void>;
  fills(after: string, pageToken?: string): Promise<any[]>;
  asset(symbol: string): Promise<any | null>;
  assets(): Promise<any[]>;
  latestQuote(symbol: string): Promise<any | null>;
  latestTrade(symbol: string): Promise<any | null>;
  dailyBars(symbol: string, start: string, end: string): Promise<any[]>;
  news(q: Record<string, string>): Promise<{ news: any[]; next_page_token: string | null }>;
}

/** Paper-only Alpaca adapter. Every URL is checked against the two allowed origins; redirects are refused. */
export function alpaca(keyId: string, secret: string, feed: "iex" | "sip", fetchImpl: typeof fetch = fetch): Alpaca {
  const headers = { "APCA-API-KEY-ID": keyId, "APCA-API-SECRET-KEY": secret, accept: "application/json" };
  async function call(kind: "trading" | "data", path: string, init: RequestInit = {}, allow404 = false): Promise<any> {
    const url = assertAllowedBrokerUrl((kind === "trading" ? PAPER_TRADING_BASE : DATA_BASE) + path, kind);
    let res: Response;
    try {
      res = await fetchImpl(url, { ...init, headers: { ...headers, ...(init.body ? { "content-type": "application/json" } : {}) }, redirect: "error", signal: AbortSignal.timeout(15000) });
    } catch (e: any) {
      // Network failure or timeout: a POST may or may not have been accepted.
      throw new BrokerError(`network ${init.method ?? "GET"} ${path}: ${e?.name ?? e}`, null, true);
    }
    if (allow404 && res.status === 404) return null;
    const text = await res.text();
    if (!res.ok) throw new BrokerError(`${res.status} ${path}: ${text.slice(0, 300)}`, res.status, res.status >= 500);
    return text ? JSON.parse(text) : null;
  }
  const q = (o: Record<string, string>) => "?" + new URLSearchParams(o).toString();
  return {
    account: () => call("trading", "/v2/account"),
    clock: () => call("trading", "/v2/clock"),
    calendar: (start, end) => call("trading", `/v2/calendar${q({ start, end })}`),
    positions: () => call("trading", "/v2/positions"),
    orders: (o) => call("trading", `/v2/orders${q(o)}`),
    orderByClientId: (id) => call("trading", `/v2/orders:by_client_order_id${q({ client_order_id: id })}`, {}, true),
    submitOrder: (o) => call("trading", "/v2/orders", { method: "POST", body: JSON.stringify(o) }),
    cancelOrder: async (id) => { await call("trading", `/v2/orders/${encodeURIComponent(id)}`, { method: "DELETE" }, true); },
    fills: (after, pageToken) => call("trading", `/v2/account/activities/FILL${q({ after, direction: "asc", page_size: "100", ...(pageToken ? { page_token: pageToken } : {}) })}`),
    asset: (s) => call("trading", `/v2/assets/${encodeURIComponent(s)}`, {}, true),
    assets: () => call("trading", `/v2/assets${q({ status: "active", asset_class: "us_equity" })}`),
    latestQuote: async (s) => (await call("data", `/v2/stocks/${encodeURIComponent(s)}/quotes/latest${q({ feed })}`, {}, true))?.quote ?? null,
    latestTrade: async (s) => (await call("data", `/v2/stocks/${encodeURIComponent(s)}/trades/latest${q({ feed })}`, {}, true))?.trade ?? null,
    // Completed-session daily bars are older than 15 minutes, so the consolidated SIP history is used for volume.
    dailyBars: async (s, start, end) => (await call("data", `/v2/stocks/${encodeURIComponent(s)}/bars${q({ timeframe: "1Day", start, end, limit: "40", adjustment: "raw", feed: "sip" })}`))?.bars ?? [],
    news: (o) => call("data", `/v1beta1/news${q(o)}`),
  };
}
