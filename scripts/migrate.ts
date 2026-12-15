import { migrationFiles } from "./env.ts";
import { connect } from "../src/db/postgres.ts";
import { migrate } from "../src/db/migrate.ts";
const url = process.env.DATABASE_URL;
if (!url) { console.error("BLOCKED: DATABASE_URL unset"); process.exit(2); }
const { db, end } = connect(url);
try { console.log("applied:", await migrate(db, migrationFiles())); } finally { await end(); }
