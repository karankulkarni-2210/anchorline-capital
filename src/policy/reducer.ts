import { z } from "zod";

/** Issuer press-release wires, identified by the article's own host (origin), not by the aggregator that relays it. */
export const WIRE_SOURCES = ["wire:prnewswire", "wire:globenewswire", "wire:businesswire"] as const;

// Hard invariants live in the schema bounds: any combination of valid fields is itself valid.
export const PolicyParams = z.object({
  maxWeightBps: z.number().int().min(100).max(1000),          // never above the committee's 10%
  minCashUsd: z.number().min(0).max(100000),
  maxPositions: z.number().int().min(0).max(20),
  entriesPaused: z.boolean(),
  excludedSymbols: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).max(200),
  excludedSectors: z.array(z.string().min(2).max(60)).max(50),
  maxHoldingSessions: z.number().int().min(1).max(3),          // never longer than three trading days
  allowedSources: z.array(z.enum(["sec:edgar", "alpaca:benzinga", ...WIRE_SOURCES])).min(0),
}).strict();
export type PolicyParams = z.infer<typeof PolicyParams>;

export const DEFAULT_POLICY: PolicyParams = {
  maxWeightBps: 1000, minCashUsd: 0, maxPositions: 12, entriesPaused: false,
  excludedSymbols: [], excludedSectors: [], maxHoldingSessions: 3, allowedSources: ["sec:edgar", "alpaca:benzinga"],
};

export const FIELDS = Object.keys(DEFAULT_POLICY) as (keyof PolicyParams)[];
export const Operation = z.object({
  field: z.enum(FIELDS as [keyof PolicyParams, ...(keyof PolicyParams)[]]),
  operator: z.enum(["set", "add", "remove"]),
  value: z.union([z.number(), z.boolean(), z.string(), z.array(z.string())]),
  unit: z.enum(["bps", "percent", "usd", "count", "sessions", "boolean", "symbol", "sector", "source", "none"]),
  quote: z.string().min(1),
}).strict();
export type Operation = z.infer<typeof Operation>;

function norm(op: Operation): unknown {
  if (op.field === "maxWeightBps") {
    if (typeof op.value !== "number") throw new Error("maxWeightBps needs a number");
    if (op.unit === "percent") return Math.round(op.value * 100);
    if (op.unit === "bps") return op.value;
    throw new Error("maxWeightBps unit must be percent or bps");
  }
  if (op.field === "minCashUsd" && op.unit !== "usd") throw new Error("minCashUsd unit must be usd");
  if (op.field === "maxHoldingSessions" && op.unit !== "sessions") throw new Error("maxHoldingSessions unit must be sessions");
  if (op.field === "excludedSymbols") return (Array.isArray(op.value) ? op.value : [String(op.value)]).map((s) => s.toUpperCase());
  return op.value;
}

/** Apply a whole patch or nothing. Throws with the first violated invariant. */
export function applyPatch(current: PolicyParams, ops: Operation[]): PolicyParams {
  if (!ops.length) throw new Error("empty patch");
  const next: any = structuredClone(current);
  for (const raw of ops) {
    const op = Operation.parse(raw);
    const v = norm(op);
    const cur = next[op.field];
    if (Array.isArray(cur)) {
      const items = (Array.isArray(v) ? v : [v]).map(String);
      if (op.operator === "set") next[op.field] = [...new Set(items)];
      else if (op.operator === "add") next[op.field] = [...new Set([...cur, ...items])];
      else next[op.field] = cur.filter((x: string) => !items.includes(x));
    } else {
      if (op.operator !== "set") throw new Error(`${op.field} only supports set`);
      next[op.field] = v;
    }
  }
  return PolicyParams.parse(next);
}

export interface PolicyVersion { id: number; version: number; diff: Operation[]; effective_from: string | Date; expires_at: string | Date | null; status: string; }

/** Effective params at time t: defaults + every non-expired patch in version order. Handles overlapping intervals. */
export function effectiveAt(versions: PolicyVersion[], t: Date): { params: PolicyParams; appliedIds: number[] } {
  let params = DEFAULT_POLICY;
  const appliedIds: number[] = [];
  for (const v of [...versions].sort((a, b) => a.version - b.version)) {
    if (new Date(v.effective_from) > t) continue;
    if (v.expires_at && new Date(v.expires_at) <= t) continue;
    if (!v.diff?.length) { appliedIds.push(v.id); continue; }
    params = applyPatch(params, v.diff);
    appliedIds.push(v.id);
  }
  return { params, appliedIds };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Deterministic, conservative date reading. Returns null for "now", undefined when not understood (=> review). */
export function parseWhen(text: string | null | undefined, receivedAt: Date, sessionTimes: { sessionDate: string; openUtc: Date; closeUtc: Date }[]): Date | null | undefined {
  if (!text || !text.trim()) return null;
  const t = text.trim().toLowerCase();
  if (/^(now|immediately|effective immediately|from now on|today|with immediate effect)$/.test(t)) return null;
  let date: string | undefined;
  const iso = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  const md = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/) || t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  if (iso) date = `${iso[1]}-${iso[2]}-${iso[3]}`;
  else if (md) {
    const [mon, day] = isNaN(Number(md[1])) ? [md[1], md[2]] : [md[2], md[1]];
    date = `${receivedAt.getUTCFullYear()}-${String(MONTHS.indexOf(mon.slice(0, 3)) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  } else if (/\btomorrow\b/.test(t)) {
    const next = sessionTimes.find((s) => s.openUtc > receivedAt && s.sessionDate > etDate(receivedAt));
    if (!next) return undefined;
    date = next.sessionDate;
  }
  if (!date) return undefined;
  const s = sessionTimes.find((x) => x.sessionDate === date);
  if (!s) return undefined;
  // "until/through X" ends after that session's close; "from X" starts at that session's open.
  return /\b(until|through|thru|till|end of|expires?)\b/.test(t) ? s.closeUtc : s.openUtc;
}

export function etDate(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
