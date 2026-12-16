// Starts the dashboard on the live pilot database with ONLY what the web app may hold: the read-only DB role,
// the session secret and public settings. Broker, model and Gmail secrets never reach the web process.
//   npm run web            (expects `next build` to have run; npm run web:build does both)
import "./env.ts";
import { spawn } from "node:child_process";

const ALLOWED = ["READONLY_DATABASE_URL", "SESSION_SECRET", "PUBLIC_APP_URL", "PILOT_START_ET", "PILOT_END_ET"] as const;
if (!process.env.READONLY_DATABASE_URL) { console.error("READONLY_DATABASE_URL missing; run npm run setup:db -- write"); process.exit(1); }
const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", TZ: "UTC" };
for (const k of ALLOWED) if (process.env[k]) env[k] = process.env[k]!;
const port = process.argv[2] ?? "3100";
console.log(`Dashboard on http://127.0.0.1:${port}/review (live pilot data, read-only role). Passing: ${Object.keys(env).filter((k) => (ALLOWED as readonly string[]).includes(k)).join(", ")}`);
const child = spawn("npx", ["next", "start", "-p", port, "-H", "127.0.0.1"], { env, stdio: "inherit" });
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => child.kill(s));
child.on("exit", (c) => process.exit(c ?? 0));
