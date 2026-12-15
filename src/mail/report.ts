import type { Db } from "../db/index.ts";
import { one } from "../db/index.ts";
import { usd, D } from "../money.ts";
import { etString, istString } from "../util.ts";

export interface ReportPayload {
  sessionDate: string; asOf: string; asOfEt: string; asOfIst: string; priorCutoff: string | null; firstReport: boolean; status: string;
  fills: { side: string; symbol: string; qty: string; price: string; at: string; reason: string; url: string | null; title: string | null }[];
  closed: { symbol: string; pnl: string | null; exitReason: string | null }[];
  open: { symbol: string; qty: string; deadline: string | null }[];
  equity: string | null; cash: string | null; snapshotAt: string | null;
  policyChanges: { id: number; version: number; summary: string; effectiveFrom: string }[];
  funnel: { events: number; reasons: Record<string, number> };
  incidents: { key: string; message: string; effect: string }[];
  cost: { date: string; knownUsd: string; unknown: number } | null;
  dashboardUrl: string | null;
}

export async function buildPayload(db: Db, env: string, sessionDate: string, now: Date, dashboardUrl: string | null, pilotStart: string): Promise<ReportPayload> {
  const prior = await one<any>(db, "select frozen_at from reports where env=$1 and session_date < $2 order by session_date desc limit 1", [env, sessionDate]);
  const since = prior?.frozen_at ?? new Date(pilotStart + "T00:00:00Z").toISOString();
  const fills = await db.query<any>(`select f.side, f.symbol, f.qty, f.price, f.filled_at, coalesce(c.exit_reason,'') exit_reason, d.operands->'evidence'->>'mechanism' mechanism, e.url, e.title
    from fills f left join cycles c on c.id=f.cycle_id left join decisions d on d.id=c.decision_id left join events e on e.id=d.event_id
    where f.env=$1 and f.filled_at > $2 and f.filled_at <= $3 order by f.filled_at`, [env, since, now.toISOString()]);
  const closed = await db.query<any>("select symbol, realized_pnl, exit_reason from cycles where env=$1 and status='closed' and closed_at > $2 and closed_at <= $3", [env, since, now.toISOString()]);
  const open = await db.query<any>("select symbol, entry_qty - exit_qty q, deadline_session::text d from cycles where env=$1 and status in ('open','reducing')", [env]);
  const snap = await one<any>(db, "select equity, cash, taken_at from snapshots where env=$1 order by taken_at desc limit 1", [env]);
  const pols = await db.query<any>("select id, version, diff, effective_from from policies where env=$1 and created_at > $2 and version > 1 order by version", [env, since]);
  const ev = await one<any>(db, "select count(*)::int n from events where env=$1 and first_seen_at > $2", [env, since]);
  const reasons = Object.fromEntries((await db.query<any>("select reason_code, count(*)::int n from decisions where env=$1 and decided_at > $2 group by 1 order by 2 desc", [env, since])).map((r) => [r.reason_code, r.n]));
  const inc = await db.query<any>("select key, message, effect from incidents where env=$1 and resolved_at is null order by severity desc, opened_at limit 8", [env]);
  const costRow = await one<any>(db, "select max(et_date)::text d, sum(amount_usd) k, count(*) filter (where amount_usd is null) u from costs where env=$1 and et_date = (select max(et_date) from costs where env=$1)", [env]);
  const buys = fills.filter((f) => f.side === "buy").length, sells = fills.length - buys;
  const status = !snap ? "Data missing" : inc.some((i: any) => /freeze|frozen/i.test(i.effect)) ? "Blocked" : buys ? "Activity" : sells ? "Exits only" : ev.n === 0 ? "No news" : "Quiet";
  return {
    sessionDate, asOf: now.toISOString(), asOfEt: etString(now), asOfIst: istString(now), priorCutoff: prior?.frozen_at ? new Date(prior.frozen_at).toISOString() : null, firstReport: !prior, status,
    fills: fills.map((f) => ({ side: f.side, symbol: f.symbol, qty: String(f.qty), price: String(f.price), at: new Date(f.filled_at).toISOString(), reason: f.side === "buy" ? (f.mechanism ?? "entry") : (f.exit_reason || "exit"), url: f.url, title: f.title })),
    closed: closed.map((c) => ({ symbol: c.symbol, pnl: c.realized_pnl, exitReason: c.exit_reason })),
    open: open.map((o) => ({ symbol: o.symbol, qty: String(o.q), deadline: o.d })),
    equity: snap?.equity ?? null, cash: snap?.cash ?? null, snapshotAt: snap ? new Date(snap.taken_at).toISOString() : null,
    policyChanges: pols.map((p) => ({ id: Number(p.id), version: p.version, summary: (p.diff as any[]).map((d) => `${d.field} ${d.operator} ${JSON.stringify(d.value)}${d.unit === "percent" ? "%" : ""}`).join("; "), effectiveFrom: new Date(p.effective_from).toISOString() })),
    funnel: { events: ev.n, reasons }, incidents: inc,
    cost: costRow?.d ? { date: costRow.d, knownUsd: String(costRow.k ?? 0), unknown: Number(costRow.u) } : null,
    dashboardUrl,
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

export function subjectFor(p: ReportPayload) { return `Anchorline | ${p.sessionDate} | ${p.status} | Paper`; }

export function renderText(p: ReportPayload): string {
  const L: string[] = [];
  L.push(`Anchorline Capital · Paper portfolio · pre-open report for US session ${p.sessionDate}`, `As of ${p.asOfEt} / ${p.asOfIst}`, "");
  L.push(p.firstReport ? "First report: no prior session report exists." : `Activity since prior report (${p.priorCutoff}):`);
  if (!p.fills.length) L.push(p.status === "Data missing" ? "Broker data is missing; no activity can be confirmed." : "No fills.");
  for (const f of p.fills) L.push(`- ${f.side.toUpperCase()} ${f.qty} ${f.symbol} @ ${usd(f.price)} (${f.at}) — ${f.reason}${f.url ? ` — ${f.url}` : ""}`);
  if (p.closed.length) { L.push("", "Closed positions:"); for (const c of p.closed) L.push(`- ${c.symbol}: ${usd(c.pnl)} (${c.exitReason ?? "exit"})`); }
  L.push("", "Open exposure and exit deadlines:");
  if (!p.open.length) L.push("- None."); else for (const o of p.open) L.push(`- ${o.symbol} ${o.qty} sh, must exit by session ${o.deadline ?? "unknown"}`);
  L.push("", `Equity ${usd(p.equity)} · Cash ${usd(p.cash)} · snapshot ${p.snapshotAt ?? "none"}`);
  const top = Object.entries(p.funnel.reasons).slice(0, 4).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(", ");
  L.push("", `Candidates (not fills): ${p.funnel.events} new stories/filings seen${top ? `; outcomes: ${top}` : ""}.`);
  if (p.policyChanges.length) { L.push("", "Rule changes applied:"); for (const c of p.policyChanges) L.push(`- v${c.version} (#${c.id}) from ${c.effectiveFrom}: ${c.summary}`); }
  if (p.incidents.length) { L.push("", "Open issues:"); for (const i of p.incidents) L.push(`- ${i.message} → ${i.effect}`); }
  L.push("", p.cost ? `Operating cost ${p.cost.date} (ET): ${usd(p.cost.knownUsd)} known${p.cost.unknown ? `, ${p.cost.unknown} item(s) unknown` : ""}. Kept separate from paper returns.` : "Operating cost: not yet recorded.");
  if (p.dashboardUrl) L.push("", `Dashboard: ${p.dashboardUrl}`);
  L.push("", "Paper trading only. No real funds. Not investment advice.");
  return L.join("\n");
}

export function renderHtml(p: ReportPayload): string {
  const body = esc(renderText(p)).replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#102737;background:#F7F9FA;margin:0;padding:24px"><div style="max-width:680px;margin:0 auto;background:#fff;border:1px solid #dde3e8;border-radius:6px;padding:24px"><h1 style="font-size:20px;margin:0 0 4px">Anchorline Capital</h1><p style="margin:0 0 16px;color:#506373;font-size:13px">Paper portfolio · ${esc(p.status)}</p><pre style="white-space:pre-wrap;font-family:inherit;font-size:14px;line-height:20px;margin:0">${body}</pre></div></body></html>`;
}

/** Freeze the payload once per session; the outbox row has a unique key so it is sent at most once. */
export async function freezeReport(db: Db, env: string, sessionDate: string, now: Date, to: string, fromDomain: string, dashboardUrl: string | null, pilotStart: string, late: boolean) {
  const exists = await one(db, "select id from reports where env=$1 and session_date=$2", [env, sessionDate]);
  if (exists) return null;
  const p = await buildPayload(db, env, sessionDate, now, dashboardUrl, pilotStart);
  const subject = subjectFor(p) + (late ? " (late)" : "");
  return db.tx(async (t) => {
    const r = await one<{ id: number }>(t, "insert into reports(env, session_date, status_label, subject, html, text_body, payload) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id", [env, sessionDate, p.status, subject, renderHtml(p), renderText(p), JSON.stringify(p)]);
    if (!r) return null;
    await t.query("insert into outbox(env, kind, dedupe_key, report_id, to_addr, subject, message_id, status) values ($1,'report',$2,$3,$4,$5,$6,$7) on conflict do nothing",
      [env, `report:${sessionDate}`, r.id, to, subject, `<report-${sessionDate}-${env}@${fromDomain}>`, "pending"]);
    return r.id;
  });
}
export { D };
