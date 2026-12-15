import { usd as usdRaw, D } from "../money.ts";
// Missing is never $0: every formatter says "unavailable" for null.
export const usd = (v: unknown) => (v === null || v === undefined || v === "" ? "unavailable" : usdRaw(String(v)));
export const signedUsd = (v: unknown) => { if (v === null || v === undefined) return "unavailable"; const d = D(String(v)); return (d.gt(0) ? "+" : "") + usdRaw(d); };
export const pct = (v: unknown, digits = 2) => { if (v === null || v === undefined) return "unavailable"; const d = D(String(v)); return `${d.gt(0) ? "+" : d.lt(0) ? "−" : ""}${d.abs().toFixed(digits)}%`; };
export const weightPct = (w: unknown) => (w === null || w === undefined ? "unavailable" : `${D(String(w)).mul(100).toFixed(2)}%`);
export const tinyUsd = (v: unknown) => { if (v === null || v === undefined) return "unknown"; const d = D(String(v)); return d.abs().lt(1) && !d.isZero() ? `$${d.toFixed(6)}` : usdRaw(d); };
export const tone = (v: unknown) => (v === null || v === undefined ? "" : D(String(v)).gt(0) ? "gain" : D(String(v)).lt(0) ? "loss" : "");
export const word = (v: unknown) => (v === null || v === undefined ? "" : D(String(v)).gt(0) ? "gain" : D(String(v)).lt(0) ? "loss" : "flat");
const fmt = (tz: string, d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
export const et = (v: unknown) => (v ? `${fmt("America/New_York", new Date(String(v)))} ET` : "unavailable");
export const ist = (v: unknown) => (v ? `${fmt("Asia/Kolkata", new Date(String(v)))} IST` : "unavailable");
export const qty = (v: unknown) => (v === null || v === undefined ? "unavailable" : D(String(v)).toString());
