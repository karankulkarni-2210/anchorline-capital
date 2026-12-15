import { existsSync, readFileSync, readdirSync } from "node:fs";
// Loads the local env file without echoing it. Values never leave this process except to their own provider.
const f = new URL("../.env", import.meta.url);
if (existsSync(f)) process.loadEnvFile(f);
export const migrationFiles = () => { const dir = new URL("../db/migrations/", import.meta.url); return readdirSync(dir).filter((n) => n.endsWith(".sql")).map((name) => ({ name, sql: readFileSync(new URL(name, dir), "utf8") })); };
