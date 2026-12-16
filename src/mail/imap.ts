import { ImapFlow } from "imapflow";
import PostalMime from "postal-mime";
import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import { sha256 } from "../util.ts";
import { beat, openIncident, resolveIncident } from "../incidents.ts";

export interface MailCreds { user: string; pass: string; host: string; port: number; }
export interface FetchedMail { uid: number; raw: Uint8Array; internalDate: Date; }
export interface MailSource { poll(sinceUid: number, uidValidity: bigint | null, since: Date): Promise<{ uidValidity: bigint; messages: FetchedMail[] }>; }

export function imapSource(c: MailCreds): MailSource {
  return {
    async poll(sinceUid, uidValidity, since) {
      const client = new ImapFlow({ host: c.host, port: c.port, secure: true, auth: { user: c.user, pass: c.pass }, logger: false, tls: { rejectUnauthorized: true }, socketTimeout: 60000 });
      // ImapFlow also emits socket timeouts as an "error" event; unhandled, that kills the worker. The awaited call still rejects.
      client.on("error", () => {});
      await client.connect();
      try {
        const box = await client.mailboxOpen("INBOX", { readOnly: true });
        const v = BigInt(box.uidValidity);
        const reset = uidValidity !== null && v !== uidValidity;
        // Unread flags are ignored; selection is by UID (or by date after a UIDVALIDITY reset, deduped by Message-ID).
        const uids = (reset || sinceUid === 0) ? ((await client.search({ since }, { uid: true })) || []) : ((await client.search({ uid: `${sinceUid + 1}:*` }, { uid: true })) || []).filter((u) => u > sinceUid);
        const messages: FetchedMail[] = [];
        for (const uid of uids.slice(0, 40)) {
          const m = await client.fetchOne(String(uid), { source: true, internalDate: true }, { uid: true });
          if (m && m.source) messages.push({ uid, raw: new Uint8Array(m.source), internalDate: new Date(m.internalDate as any) });
        }
        return { uidValidity: v, messages };
      } finally { await client.logout().catch(() => client.close()); }
    },
  };
}

/** Persist every new message into the durable inbox before advancing the cursor. */
export async function pollInbox(db: Db, env: string, src: MailSource, pilotStart: string, trusted: string) {
  const cur = await one<any>(db, "select * from mail_cursor where env=$1", [env]);
  await db.query("insert into mail_cursor(env, last_poll_at) values ($1, now()) on conflict (env) do update set last_poll_at=now()", [env]);
  const since = new Date(pilotStart + "T00:00:00Z"); since.setUTCDate(since.getUTCDate() - 2);
  let r;
  try { r = await src.poll(Number(cur?.last_uid ?? 0), cur?.uidvalidity ? BigInt(cur.uidvalidity) : null, since); }
  catch (e: any) {
    await beat(db, "mail_poll", false, { error: String(e?.message ?? e).slice(0, 200) });
    await openIncident(db, env, { key: "mail_unreachable", severity: "warn", dependency: "gmail-imap", message: String(e?.message ?? e).slice(0, 200), effect: "Entries blocked once mailbox freshness exceeds 3 minutes; exits continue", lastGoodAt: cur?.last_ok_at ?? null, nextRetryAt: new Date(Date.now() + 60000) });
    throw e;
  }
  let maxUid = r.uidValidity === (cur?.uidvalidity ? BigInt(cur.uidvalidity) : null) ? Number(cur?.last_uid ?? 0) : 0;
  let stored = 0;
  for (const m of r.messages) {
    const parsed = await PostalMime.parse(m.raw);
    const messageId = (parsed.messageId || `no-id-${await sha256(new TextDecoder().decode(m.raw.slice(0, 4000)))}`).trim();
    const text = parsed.text || (parsed.html ? parsed.html.replace(/<[^>]+>/g, " ") : "");
    const ins = await db.query(`insert into inbox(env, uidvalidity, uid, message_id, content_hash, from_addr, received_at, auth, status, redacted_text, corr)
      values ($1,$2,$3,$4,$5,$6,$7,$8,'new',$9,$10) on conflict do nothing returning id`,
      [env, r.uidValidity.toString(), m.uid, messageId, await sha256(text), parsed.from?.address?.toLowerCase() ?? null, m.internalDate.toISOString(),
       JSON.stringify({ headers: parsed.headers.filter((h) => ["from", "authentication-results", "arc-authentication-results", "received-spf", "dkim-signature", "reply-to", "date", "subject"].includes(h.key.toLowerCase())).map((h) => ({ key: h.key, value: h.value.slice(0, 2000) })) }),
       // Only trusted-sender bodies are kept (still never public); everything else keeps no body.
       parsed.from?.address?.toLowerCase() === trusted.toLowerCase() ? text.slice(0, 20000) : null, `mail:${m.uid}`]);
    stored += ins.length;
    maxUid = Math.max(maxUid, m.uid);
  }
  await db.query("update mail_cursor set uidvalidity=$2, last_uid=$3, last_ok_at=now() where env=$1", [env, r.uidValidity.toString(), maxUid]);
  await beat(db, "mail_poll", true, { fetched: r.messages.length, stored });
  await resolveIncident(db, env, "mail_unreachable");
  return { fetched: r.messages.length, stored };
}
