import { loadConfig } from "./config.ts";
import { alpaca } from "./broker/paper.ts";
import { imapSource } from "./mail/imap.ts";
import { smtpSender, sentChecker } from "./mail/smtp.ts";
import type { Db } from "./db/index.ts";
import type { Deps } from "./worker.ts";
import prices from "../config/prices.json" with { type: "json" };

/** Wire real providers from environment. Used by the edge worker only (the web app never sees these secrets). */
export function realDeps(env: Record<string, string | undefined>, db: Db, owner: string): Deps {
  const cfg = loadConfig(env);
  if (cfg.APP_MODE !== "paper") throw new Error("worker requires APP_MODE=paper (fixture mode never touches providers)");
  const creds = { user: cfg.GMAIL_ADDRESS!, pass: cfg.GOOGLE_APP_PASSWORD! };
  const p = (prices as any).models?.[cfg.GEMINI_MODEL!];
  return {
    db, env: "pilot", cfg, owner, now: () => new Date(),
    broker: alpaca(cfg.ALPACA_KEY_ID!, cfg.ALPACA_SECRET_KEY!, cfg.ALPACA_DATA_FEED),
    model: { db, env: "pilot", apiKey: cfg.GEMINI_API_KEY, model: cfg.GEMINI_MODEL, price: p ? { ...p, version: `${cfg.GEMINI_MODEL}@${p.effectiveDate}` } : undefined },
    mail: imapSource({ ...creds, host: cfg.IMAP_HOST, port: cfg.IMAP_PORT }),
    send: smtpSender({ ...creds, host: cfg.SMTP_HOST, port: cfg.SMTP_PORT }),
    checkSent: sentChecker({ ...creds, host: cfg.IMAP_HOST, port: cfg.IMAP_PORT }),
  };
}
