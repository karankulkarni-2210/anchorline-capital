// Pure helpers for scripts/setup-env.ts (unit-tested in tests/unit/setup-env.test.ts).

export function parseEnv(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 1) continue;
    let v = line.slice(i + 1).trim();
    if (/^["']/.test(v)) { const q = v[0]; const end = v.indexOf(q, 1); v = end > 0 ? v.slice(1, end) : v.slice(1); }
    else v = v.startsWith("#") ? "" : v.replace(/\s+#.*$/, "").trim();
    m.set(line.slice(0, i).trim(), v);
  }
  return m;
}

/** Rebuild .env from the template's line order, filling values; template comments are kept. */
export function renderEnv(template: string, values: Map<string, string>): string {
  const seen = new Set<string>();
  const out = template.replace(/\s+$/, "").split(/\r?\n/).map((line) => {
    const m = /^([A-Z0-9_]+)=/.exec(line.trim());
    if (!m) return line;
    seen.add(m[1]);
    const v = values.get(m[1]) ?? "";
    return `${m[1]}=${/[\s#"']/.test(v) ? JSON.stringify(v) : v}`;
  });
  for (const [k, v] of values) if (!seen.has(k) && v) out.push(`${k}=${/[\s#"']/.test(v) ? JSON.stringify(v) : v}`);
  return out.join("\n").replace(/\n*$/, "\n");
}

export type Check = (v: string) => string | null; // null = valid, else a message

export const checks: Record<string, Check> = {
  ALPACA_KEY_ID: (v) => (v.startsWith("AK") ? "That is a LIVE key (starts with AK). Switch the Alpaca dashboard to Paper and generate a paper key (starts with PK)." : /^PK[A-Z0-9]{10,}$/.test(v) ? null : "Paper key IDs start with PK followed by letters and digits."),
  ALPACA_SECRET_KEY: (v) => (v.length >= 20 && !/\s/.test(v) ? null : "The secret key looks too short or contains spaces."),
  GEMINI_API_KEY: (v) => (v.length >= 20 && !/\s/.test(v) ? null : "The Gemini key looks too short or contains spaces."),
  GMAIL_ADDRESS: (v) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? (v.toLowerCase() === "squad_1@pg27.mesaschool.co" ? "Use your own dedicated mailbox, not the squad address." : null) : "Enter a full email address."),
  GOOGLE_APP_PASSWORD: (v) => (/^[a-z]{16}$/.test(v) ? null : "An app password is 16 letters (spaces are removed automatically)."),
  DATABASE_URL: (v) => (/^https?:\/\//.test(v) ? "That is the Supabase web URL. Use Connect → Session pooler: it starts with postgresql://" : /^postgres(ql)?:\/\/[^@\s]+@[^\s/]+\/\S+$/.test(v) ? (v.includes("[YOUR-PASSWORD]") ? "Replace [YOUR-PASSWORD] with your database password." : null) : "Expected postgresql://user:password@host:port/postgres"),
};

export const normalize: Record<string, (v: string) => string> = {
  GOOGLE_APP_PASSWORD: (v) => v.replace(/\s+/g, "").toLowerCase(),
};

export function mask(v: string) { return v ? `…${v.slice(-4)}` : "(empty)"; }
