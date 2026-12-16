import { existsSync, readFileSync, readdirSync, renameSync } from "node:fs";
// Loads the worker's secrets without echoing them. Values never leave this process except to their own provider.
// The file is .env.worker, not .env: Next.js auto-loads .env, which would hand provider secrets to the web app.
export const WORKER_ENV = new URL("../.env.worker", import.meta.url);
const legacy = new URL("../.env", import.meta.url);
if (existsSync(legacy) && !existsSync(WORKER_ENV)) renameSync(legacy, WORKER_ENV); // one-time move, content untouched
if (existsSync(WORKER_ENV)) process.loadEnvFile(WORKER_ENV);
export const migrationFiles = () => { const dir = new URL("../db/migrations/", import.meta.url); return readdirSync(dir).filter((n) => n.endsWith(".sql")).map((name) => ({ name, sql: readFileSync(new URL(name, dir), "utf8") })); };
