export interface Header { key: string; value: string; }
export interface AuthVerdict { ok: boolean; identity: "trusted" | "other" | "inconclusive" | "forged"; reason: string; fromAddr: string | null; evidence: Record<string, string | null>; }

const ADDR = /<?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>?/g;

/** Exactly one From address, equal to the trusted sender, plus DMARC/DKIM alignment from Google's own receiving header. */
export function authenticate(headers: Header[], trusted: string): AuthVerdict {
  const trustedL = trusted.toLowerCase();
  const domain = trustedL.split("@")[1];
  const froms = headers.filter((h) => h.key.toLowerCase() === "from");
  const fromVal = froms[0]?.value ?? "";
  const addrs = [...fromVal.matchAll(ADDR)].map((m) => m[1].toLowerCase());
  const ev: Record<string, string | null> = { from: fromVal.slice(0, 200), authResults: null };
  if (froms.length !== 1 || new Set(addrs).size !== 1) return { ok: false, identity: addrs.includes(trustedL) ? "forged" : "other", reason: "from_not_single_address", fromAddr: addrs[0] ?? null, evidence: ev };
  const fromAddr = addrs[0];
  if (fromAddr !== trustedL) return { ok: false, identity: "other", reason: "sender_not_trusted", fromAddr, evidence: ev };
  // Google prepends its own Authentication-Results; only the first one is from the trusted boundary.
  const ar = headers.find((h) => h.key.toLowerCase() === "authentication-results");
  ev.authResults = ar?.value.replace(/\s+/g, " ").slice(0, 600) ?? null;
  if (!ar || !/^\s*mx\.google\.com\s*;/i.test(ar.value)) return { ok: false, identity: "inconclusive", reason: "no_google_auth_results", fromAddr, evidence: ev };
  const v = ar.value.toLowerCase();
  const dmarc = /dmarc=pass[^;]*header\.from=([a-z0-9.-]+)/.exec(v);
  const dkim = [...v.matchAll(/dkim=pass[^;]*header\.(?:i=@|d=)([a-z0-9.-]+)/g)].map((m) => m[1]);
  const dmarcAligned = !!dmarc && dmarc[1] === domain;
  const dkimAligned = dkim.some((d) => d === domain || domain.endsWith("." + d) || d.endsWith("." + domain));
  if (/dmarc=fail|dkim=fail|spf=fail/.test(v) && !dmarcAligned) return { ok: false, identity: "forged", reason: "auth_fail", fromAddr, evidence: ev };
  if (dmarcAligned || dkimAligned) return { ok: true, identity: "trusted", reason: dmarcAligned ? "dmarc_pass_aligned" : "dkim_pass_aligned", fromAddr, evidence: ev };
  return { ok: false, identity: "inconclusive", reason: "no_aligned_pass", fromAddr, evidence: ev };
}

/** Newest authored text only: drop quoted history, forwarded blocks and signatures, then redact contact details. */
export function newestAuthoredText(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const l = line.trim();
    if (/^On .{4,200}wrote:$/i.test(l) || /^-{2,}\s*(Original|Forwarded) Message/i.test(l) || /^Begin forwarded message/i.test(l) || /^(From|Sent|To|Subject):\s/i.test(l) && out.length > 0) break;
    if (l === "--" || l === "-- " || /^Sent from my /i.test(l) || /^(regards|best|thanks|thank you|cheers),?$/i.test(l)) break;
    if (l.startsWith(">")) continue;
    out.push(line);
  }
  return redactPersonal(out.join("\n").trim()).slice(0, 4000);
}

export function redactPersonal(t: string): string {
  return t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]").replace(/\+?\d[\d\s().-]{8,}\d/g, "[phone]");
}
