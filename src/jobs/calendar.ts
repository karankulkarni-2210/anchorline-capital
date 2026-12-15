import type { Db } from "../db/index.ts";
import type { Alpaca } from "../broker/paper.ts";

export interface Session { session_date: string; open_utc: Date; close_utc: Date; early_close: boolean; }

/** Convert an America/New_York wall time to UTC without a tz library (handles DST via Intl). */
export function etToUtc(date: string, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const guess = new Date(`${date}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(guess).map((p) => [p.type, p.value]));
  const asEt = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess.getTime() + (guess.getTime() - asEt));
}

function addDays(date: string, n: number) { const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

/** Pull the broker's actual calendar (holidays, early closes). Never extrapolate a missing calendar. */
export async function syncCalendar(db: Db, broker: Alpaca, startEt: string, endEt: string, env = "pilot"): Promise<number> {
  const rows = await broker.calendar(addDays(startEt, -7), addDays(endEt, 10));
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("empty broker calendar");
  for (const r of rows) {
    const open = String(r.open).slice(0, 5), close = String(r.close).slice(0, 5);
    await db.query(`insert into sessions(session_date, open_utc, close_utc, early_close, source, env) values ($1,$2,$3,$4,$5,$6)
      on conflict (session_date) do update set open_utc=excluded.open_utc, close_utc=excluded.close_utc, early_close=excluded.early_close, source=excluded.source, fetched_at=now()`,
      [r.date, etToUtc(r.date, open).toISOString(), etToUtc(r.date, close).toISOString(), close !== "16:00", JSON.stringify(r), env]);
  }
  return rows.length;
}

export async function loadSessions(db: Db): Promise<Session[]> {
  const rows = await db.query<any>("select session_date::text as session_date, open_utc, close_utc, early_close from sessions order by session_date");
  return rows.map((r) => ({ session_date: r.session_date, open_utc: new Date(r.open_utc), close_utc: new Date(r.close_utc), early_close: r.early_close }));
}

export const MIN = 60_000;
export const ENTRY_CUTOFF_MIN = 90, LIQUIDATION_LEAD_MIN = 60, REPORT_LEAD_MIN = 45, SOURCE_REFRESH_LEAD_MIN = 90;

export function pilotSessions(all: Session[], startEt: string, endEt: string) {
  return all.filter((s) => s.session_date >= startEt && s.session_date <= endEt);
}
export function sessionAt(all: Session[], t: Date) { return all.find((s) => s.open_utc <= t && t < s.close_utc) ?? null; }
export function nextSession(all: Session[], t: Date) { return all.find((s) => s.open_utc > t) ?? null; }
export function etDateOf(t: Date) { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(t); }

/** Deadline session: the earlier of the Nth session counting the first fill day as one, and the final pilot session. */
export function deadlineSession(all: Session[], firstFillSession: string, maxHoldingSessions: number, pilotEnd: string): string | null {
  const idx = all.findIndex((s) => s.session_date === firstFillSession);
  if (idx < 0) return null;
  const nth = all[idx + maxHoldingSessions - 1];
  const finalPilot = [...all].reverse().find((s) => s.session_date <= pilotEnd);
  if (!finalPilot) return nth?.session_date ?? null;
  if (firstFillSession > pilotEnd) return firstFillSession; // remediation: exit at once
  return nth && nth.session_date < finalPilot.session_date ? nth.session_date : finalPilot.session_date;
}

export function liquidationStart(s: Session) { return new Date(s.close_utc.getTime() - LIQUIDATION_LEAD_MIN * MIN); }
export function entryCutoff(s: Session) { return new Date(s.close_utc.getTime() - ENTRY_CUTOFF_MIN * MIN); }
export function reportTime(s: Session) { return new Date(s.open_utc.getTime() - REPORT_LEAD_MIN * MIN); }
