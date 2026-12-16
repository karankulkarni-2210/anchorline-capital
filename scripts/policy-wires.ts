// One-off, appended (never rewritten) rule revision for 16 Dec 2026: Alpaca News stopped carrying Benzinga and now relays
// stories through an aggregator, so the only allowed news source had zero supply. This adds the three issuer
// press-release wires, identified by article origin. Every downstream check (quote in source, public link, materiality,
// score >= 75, 10% cap, 3-session exit) is unchanged. Run once, with the student's approval:  npx tsx scripts/policy-wires.ts
import "./env.ts";
import { connect } from "../src/db/postgres.ts";
import { one } from "../src/db/index.ts";
import { loadPolicy } from "../src/mail/policy.ts";
import { applyPatch, WIRE_SOURCES, PolicyParams } from "../src/policy/reducer.ts";
import { audit } from "../src/incidents.ts";

const { db, end } = connect(process.env.DATABASE_URL!, { max: 1 });
const env = "pilot";
const diff = [{ field: "allowedSources" as const, operator: "add" as const, value: [...WIRE_SOURCES], unit: "source" as const,
  quote: "Operator revision: Alpaca News no longer carries Benzinga (0 of 502 stories on 16 Dec); add issuer press-release wires, identified by article origin. All evidence checks unchanged." }];
try {
  const now = new Date(), cur = await loadPolicy(db, env, now);
  if (WIRE_SOURCES.every((w) => (cur.params.allowedSources as string[]).includes(w))) { console.log("already allowed; nothing appended"); process.exit(0); }
  const params = PolicyParams.parse(applyPatch(cur.params, diff));
  await db.tx(async (t) => {
    const last = await one<any>(t, "select max(version) v from policies where env=$1", [env]);
    const p = await one<{ id: number }>(t, "insert into policies(env, version, parent_id, params, diff, effective_from, status, corr) values ($1,$2,$3,$4,$5,$6,'active','operator-wire-sources') returning id",
      [env, Number(last.v) + 1, cur.id, JSON.stringify(params), JSON.stringify(diff), now]);
    await audit(t, env, "operator", "policy_appended", "policies", p!.id, { from: cur.id, diff }, "operator-wire-sources");
    console.log(`appended policy id ${p!.id} as version ${Number(last.v) + 1}, parent ${cur.id}`);
  });
} finally { await end(); }
