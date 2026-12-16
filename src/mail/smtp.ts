import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import type { Db } from "../db/index.ts";
import { audit, openIncident } from "../incidents.ts";
import type { MailCreds } from "./imap.ts";

export type Sender = (m: { from: string; to: string; subject: string; text: string; html: string; messageId: string }) => Promise<{ response: string; accepted: string[] }>;
export type SentChecker = (messageId: string) => Promise<boolean>;

export function smtpSender(c: MailCreds): Sender {
  const t = nodemailer.createTransport({ host: c.host, port: c.port, secure: true, auth: { user: c.user, pass: c.pass }, connectionTimeout: 20000, socketTimeout: 30000 });
  return async (m) => {
    const r = await t.sendMail({ from: m.from, replyTo: m.from, to: m.to, subject: m.subject, text: m.text, html: m.html, messageId: m.messageId });
    return { response: String(r.response), accepted: (r.accepted as any[]).map(String) };
  };
}

/** Uncertain acceptance is reconciled against the Sent folder by Message-ID before any retry. */
export function sentChecker(c: MailCreds): SentChecker {
  return async (messageId) => {
    const client = new ImapFlow({ host: c.host, port: c.port, secure: true, auth: { user: c.user, pass: c.pass }, logger: false });
    // ImapFlow also emits socket timeouts as an "error" event; unhandled, that kills the worker. The awaited call still rejects.
    client.on("error", () => {});
    await client.connect();
    try {
      await client.mailboxOpen("[Gmail]/Sent Mail", { readOnly: true });
      const hits = await client.search({ header: { "message-id": messageId } }, { uid: true });
      return !!hits && hits.length > 0;
    } finally { await client.logout().catch(() => client.close()); }
  };
}

const MAX_ATTEMPTS = 5;
export async function drainOutbox(db: Db, env: string, from: string, send: Sender, checkSent: SentChecker) {
  const rows = await db.query<any>("select o.*, r.html, r.text_body from outbox o left join reports r on r.id=o.report_id where o.env=$1 and o.status in ('pending','unknown') and o.next_attempt_at <= now() order by o.id limit 5", [env]);
  for (const o of rows) {
    if (o.status === "unknown" || o.attempts > 0) {
      if (await checkSent(o.message_id)) { await db.query("update outbox set status='accepted', accepted_at=now(), provider_response='found in Sent by Message-ID' where id=$1", [o.id]); continue; }
    }
    const claimed = await db.query("update outbox set status='sending', attempts=attempts+1 where id=$1 and status in ('pending','unknown') returning id", [o.id]);
    if (!claimed.length) continue;
    try {
      const r = await send({ from, to: o.to_addr, subject: o.subject, text: o.text_body ?? o.subject, html: o.html ?? `<p>${o.subject}</p>`, messageId: o.message_id });
      await db.query("update outbox set status=$2, accepted_at=now(), provider_response=$3 where id=$1", [o.id, r.accepted.length ? "accepted" : "failed", r.response.slice(0, 300)]);
      await audit(db, env, "smtp", "accepted", "outbox", o.id, { messageId: o.message_id, response: r.response.slice(0, 120) });
    } catch (e: any) {
      const code = Number(e?.responseCode);
      const permanent = code >= 500 && code < 600 && code !== 554 ? true : false;
      const uncertain = !code; // connection dropped: the server may have accepted it
      const next = new Date(Date.now() + Math.min(15, 2 ** (o.attempts + 1)) * 60000);
      const status = permanent || o.attempts + 1 >= MAX_ATTEMPTS ? "failed" : uncertain ? "unknown" : "pending";
      await db.query("update outbox set status=$2, last_error=$3, next_attempt_at=$4 where id=$1", [o.id, status, String(e?.message ?? e).slice(0, 300), next]);
      if (status === "failed") await openIncident(db, env, { key: `mail_send_failed:${o.dedupe_key}`, severity: "critical", dependency: "gmail-smtp", message: `Could not send ${o.subject}`, effect: "Report not delivered; recorded as missed send", recovery: "Check Gmail App Password / quota" });
    }
  }
}
