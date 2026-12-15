import { defineConfig } from "@playwright/test";

// UI tests run against `next start` reading the isolated replay DB (npm run replay -- --serve).
// BASE_URL overrides for the hosted check (signed-out, clean context).
const local = !process.env.BASE_URL;
export default defineConfig({
  testDir: "tests",
  testMatch: /ui\.spec\.ts/,
  timeout: 60_000,
  workers: 2,
  reporter: [["list"]],
  use: { baseURL: process.env.BASE_URL ?? "http://127.0.0.1:3100", timezoneId: "Asia/Kolkata", locale: "en-US" },
  webServer: local ? {
    command: "npx next start -p 3100 -H 127.0.0.1",
    url: "http://127.0.0.1:3100/api/health",
    reuseExistingServer: true,
    env: { READONLY_DATABASE_URL: "postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable", DATA_ENV: "replay", SESSION_SECRET: "fixture-only-session-secret-0123456789" },
  } : undefined,
});
