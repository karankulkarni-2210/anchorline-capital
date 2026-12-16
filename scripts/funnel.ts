// Read-only news-to-trade reconciliation: every stored event has exactly one state, every stage is counted in its own
// unit, and the residual (events not explained by any state) must be zero.   npx tsx scripts/funnel.ts [pilot|fixture]
// Uses the dashboard's read-only role. Raw provider responses are not persisted: "stored events" is the first durable
// unit (after exact-duplicate drop by provider id / accession, see storeEvents).
import "./env.ts";
import { connect } from "../src/db/postgres.ts";
import { EVENT_STATE_SQL as STATE } from "../src/accounting/funnel.ts";

const env = process.argv[2] ?? "pilot";
const { db, end } = connect(process.env.READONLY_DATABASE_URL!, { max: 1 });

try {
  const [tot] = await db.query<any>(`select count(*)::int events, count(distinct e.id)::int distinct_events,
      (select count(*)::int from decisions where env=$1) decisions, (select count(*)::int from (select event_id from decisions where env=$1 group by event_id having count(*) > 1) x) multi_decided
    from events e where e.env=$1`, [env]);
  const states = await db.query<any>(`select ${STATE} state, count(*)::int n, min(e.first_seen_at) oldest_seen, max(e.first_seen_at) newest_seen
    from events e left join decisions d on d.event_id=e.id and d.env=e.env where e.env=$1 group by 1 order by 2 desc`, [env]);
  const fresh = await db.query<any>(`select count(*) filter (where published_at > now()-interval '24 hours')::int fresh24, count(*) filter (where published_at <= now()-interval '24 hours')::int older from events where env=$1`, [env]);
  const model = await db.query<any>(`select count(*) filter (where model_call_id is not null)::int analysed from decisions where env=$1`, [env]);
  const exec = await db.query<any>(`select (select count(*)::int from orders where env=$1) orders, (select count(*)::int from orders where env=$1 and status in ('accepted','new','partially_filled','filled')) broker_accepted,
      (select count(*)::int from fills where env=$1) fills, (select count(*)::int from cycles where env=$1 and status in ('open','reducing')) open_cycles,
      (select count(*)::int from cycles where env=$1 and status='closed') closed_cycles, (select count(*)::int from source_updates where env=$1) source_updates`, [env]);
  const explained = states.reduce((s, r) => s + r.n, 0);
  console.log(JSON.stringify({ env, at: new Date().toISOString(), units: { events: "stored news/SEC events", decisions: "one per (event, symbol)", orders: "broker orders", fills: "fill records", cycles: "flat->positive->flat per symbol" },
    stored_events: tot.events, decisions: tot.decisions, events_with_more_than_one_decision: tot.multi_decided, freshness: fresh[0],
    states, analysed_by_model: model[0].analysed, execution: exec[0], residual_unexplained: tot.events - explained }, null, 2));
  if (tot.events - explained !== 0) process.exitCode = 2;
} finally { await end(); }
