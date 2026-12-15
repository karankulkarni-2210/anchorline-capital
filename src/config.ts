import { z } from "zod";

// The only hosts this system may ever call for broker work. Live trading host is blocked by construction.
export const PAPER_TRADING_BASE = "https://paper-api.alpaca.markets";
export const DATA_BASE = "https://data.alpaca.markets";
export const LIVE_TRADING_HOST = "api.alpaca.markets";

const blank = z.string().optional().transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const schema = z.object({
  APP_MODE: z.enum(["fixture", "paper"]).default("fixture"),
  PAPER_ENABLED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  PILOT_START_ET: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-12-16"),
  PILOT_END_ET: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-12-20"),
  ALPACA_KEY_ID: blank,
  ALPACA_SECRET_KEY: blank,
  EXPECTED_PAPER_ACCOUNT_ID: blank,
  ALPACA_DATA_FEED: z.enum(["iex", "sip"]).default("iex"),
  GEMINI_API_KEY: blank,
  GEMINI_MODEL: blank,
  SEC_USER_AGENT: blank,
  MAIL_PROVIDER: z.literal("gmail").default("gmail"),
  GMAIL_ADDRESS: blank,
  GOOGLE_APP_PASSWORD: blank,
  SMTP_HOST: z.literal("smtp.gmail.com").default("smtp.gmail.com"),
  SMTP_PORT: z.coerce.number().default(465),
  IMAP_HOST: z.literal("imap.gmail.com").default("imap.gmail.com"),
  IMAP_PORT: z.coerce.number().default(993),
  KARTHIK_EMAIL: z.string().email().default("squad_1@pg27.mesaschool.co"),
  DATABASE_URL: blank,
  READONLY_DATABASE_URL: blank,
  SESSION_SECRET: blank,
  PUBLIC_APP_URL: blank,
  FAMILY_WEIGHT: blank,
  MODEL_PRICE_CONFIG_PATH: blank,
  DAILY_HOSTING_USD: blank,
  DAILY_DATABASE_USD: blank,
});

export type Config = z.infer<typeof schema>;

const SECRET_KEYS = ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "GEMINI_API_KEY", "GOOGLE_APP_PASSWORD", "DATABASE_URL", "READONLY_DATABASE_URL", "SESSION_SECRET"] as const;
const PAPER_REQUIRED = ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "EXPECTED_PAPER_ACCOUNT_ID", "GEMINI_API_KEY", "GEMINI_MODEL", "SEC_USER_AGENT", "GMAIL_ADDRESS", "GOOGLE_APP_PASSWORD"] as const;

export function loadConfig(env: Record<string, string | undefined>): Config {
  const cfg = schema.parse(env);
  if (cfg.APP_MODE === "fixture") {
    // Fixture mode must never hold real credentials or send anything outward.
    const present = (["ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "GEMINI_API_KEY", "GOOGLE_APP_PASSWORD"] as const).filter((k) => cfg[k]);
    if (present.length && env.ALLOW_FIXTURE_WITH_SECRETS !== "preflight") {
      throw new Error(`fixture mode refuses real credentials: ${present.join(", ")}`);
    }
  } else {
    const missing = PAPER_REQUIRED.filter((k) => !cfg[k]);
    if (missing.length) throw new Error(`paper mode requires: ${missing.join(", ")}`);
    if (cfg.KARTHIK_EMAIL.toLowerCase() === cfg.GMAIL_ADDRESS!.toLowerCase()) throw new Error("sending mailbox must differ from the squad address");
  }
  return cfg;
}

/** Returns which paper-mode settings are missing, without throwing. */
export function missingForPaper(cfg: Config): string[] {
  return PAPER_REQUIRED.filter((k) => !cfg[k]);
}

/** Every outbound broker URL passes here. Anything but the two allowlisted origins throws. */
export function assertAllowedBrokerUrl(url: string, kind: "trading" | "data"): URL {
  const u = new URL(url);
  const allowed = kind === "trading" ? PAPER_TRADING_BASE : DATA_BASE;
  if (u.host === LIVE_TRADING_HOST) throw new Error("live trading host is blocked");
  if (u.origin !== allowed) throw new Error(`blocked ${kind} origin ${u.origin}`);
  return u;
}

export function redact(cfg: Partial<Config>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (v === undefined) out[k] = "(unset)";
    else if ((SECRET_KEYS as readonly string[]).includes(k)) out[k] = "(set, redacted)";
    else if (k === "EXPECTED_PAPER_ACCOUNT_ID") out[k] = `…${String(v).slice(-4)}`;
    else out[k] = String(v);
  }
  return out;
}

/** Strip any configured secret value from free text before logging. */
export function scrub(text: string, cfg: Partial<Config>): string {
  let t = text;
  for (const k of SECRET_KEYS) {
    const v = cfg[k];
    if (typeof v === "string" && v.length >= 6) t = t.split(v).join("[REDACTED]");
  }
  return t;
}
