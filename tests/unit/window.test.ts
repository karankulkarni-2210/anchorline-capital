import { describe, it, expect } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { pilotSessions, deadlineSession, liquidationStart, reportTime, etToUtc, type Session } from "../../src/jobs/calendar.ts";

// Real exchange calendar shape: no sessions on Sat 19 / Sun 20 Dec 2026.
const cal: Session[] = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"].map((d) => ({ session_date: d, open_utc: etToUtc(d, "09:30"), close_utc: etToUtc(d, "16:00"), early_close: false }));

describe("revised pilot window 16-20 Dec 2026 (student update, 15 Dec)", () => {
  const cfg = loadConfig({ APP_MODE: "fixture" });
  it("defaults to 16-20 Dec", () => { expect(cfg.PILOT_START_ET).toBe("2026-12-16"); expect(cfg.PILOT_END_ET).toBe("2026-12-20"); });
  it("trades only the three real sessions; the weekend adds none and 14/15 are outside", () => {
    expect(pilotSessions(cal, cfg.PILOT_START_ET, cfg.PILOT_END_ET).map((s) => s.session_date)).toEqual(["2026-12-16", "2026-12-17", "2026-12-18"]);
  });
  it("every position must be flat by Friday 18 Dec; liquidation starts 15:00 ET", () => {
    expect(deadlineSession(cal, "2026-12-16", 3, cfg.PILOT_END_ET)).toBe("2026-12-18");
    expect(deadlineSession(cal, "2026-12-18", 3, cfg.PILOT_END_ET)).toBe("2026-12-18"); // never Monday 21
    expect(liquidationStart(cal[4]).toISOString()).toBe("2026-12-18T20:00:00.000Z");
  });
  it("first report is due 08:45 ET Wed 16 Dec = 19:15 IST", () => expect(reportTime(cal[2]).toISOString()).toBe("2026-12-16T13:45:00.000Z"));
});
