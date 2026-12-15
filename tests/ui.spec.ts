import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";

const SIZES = [[1440, 900], [1280, 800], [1024, 768], [820, 1180], [768, 1024], [390, 844], [320, 720]] as const;
const ROUTES = [["desk", "/review"], ["family", "/review/family"], ["owner", "/review/owner"], ["drawer", "/review?trade=1"]] as const;
const OUT = process.env.SHOT_DIR ?? "artifacts/screens";
mkdirSync(OUT, { recursive: true });

async function audit(page: Page, errors: string[]) {
  // No horizontal page overflow.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "page overflows horizontally").toBeLessThanOrEqual(0);
  // Equal content edges on the main wrapper (<= 1 CSS px).
  const edges = await page.evaluate(() => { const w = document.querySelector("main .wrap")!.getBoundingClientRect(); const cs = getComputedStyle(document.querySelector("main .wrap")!); return { l: w.left + parseFloat(cs.paddingLeft), r: document.documentElement.clientWidth - w.right + parseFloat(cs.paddingRight) }; });
  expect(Math.abs(edges.l - edges.r), "unequal wrapper edges").toBeLessThanOrEqual(1);
  // No missing value rendered as $0.00 in a KPI.
  // A $0.00 figure is allowed only when the tile says why it is a genuine zero.
  for (const k of await page.locator(".kpi").all()) if ((await k.locator(".v").textContent())?.trim() === "$0.00") await expect(k.locator(".sub")).not.toBeEmpty();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.length} node(s) e.g. ${v.nodes[0]?.target}`)).toEqual([]);
  expect(errors).toEqual([]);
}

for (const [w, h] of SIZES) {
  for (const [name, path] of ROUTES) {
    test(`${name} @ ${w}x${h}`, async ({ page }) => {
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.setViewportSize({ width: w, height: h });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: `${OUT}/${name}-${w}x${h}.png`, fullPage: true });
      await audit(page, errors);
    });
  }
}

test("200% zoom equivalent (640 CSS px at 1280) reflows without overflow", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto("/review"); await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${OUT}/desk-zoom200.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("keyboard: skip link first, drawer opens, Escape returns focus to the row and keeps the filter", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/review?q=ACME"); await page.waitForLoadState("networkidle");
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveText("Skip to content");
  const row = page.locator("a[data-trade]").first();
  await row.focus(); await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "What changed" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Broker fills" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/q=ACME/);
  await expect(page.locator(":focus")).toHaveAttribute("data-trade", /\d+/);
});

test("identical totals across desk and owner views (same snapshot)", async ({ page }) => {
  await page.goto("/review"); const desk = (await page.locator(".kpi .v").first().textContent())?.trim();
  await page.goto("/review/owner"); const owner = (await page.locator(".kpi .v").first().textContent())?.trim();
  expect(desk).toBeTruthy(); expect(desk).toBe(owner);
});

test("private routes deny without a session and leak no portfolio data", async ({ page, request }) => {
  for (const p of ["/desk", "/family", "/owner"]) {
    await page.goto(p);
    await expect(page.locator(".banner[role=alert]")).toContainText("private access link");
    expect(await page.locator(".kpi").count()).toBe(0);
  }
  for (const p of ["/api/desk", "/api/family", "/api/owner"]) {
    const r = await request.get(p); expect(r.status()).toBe(401);
    expect(r.headers()["cache-control"]).toContain("no-store");
  }
  expect((await request.get("/review?role=owner")).status()).toBe(200); // query string never grants a role
  await page.goto("/review?role=owner"); await expect(page.getByText("Assessor view · read-only")).toBeVisible();
});

test("assessor payload carries no secrets, mail bodies or account identifiers", async ({ page }) => {
  await page.goto("/review"); const html = await page.content();
  for (const bad of [/PK[A-Z0-9]{16,}/, /GOOGLE_APP_PASSWORD/, /AIza[0-9A-Za-z_-]{20,}/, /postgres:\/\//, /raw_body|body_text/, /Karthik/]) expect(html).not.toMatch(bad);
});

test("health endpoint is public, sanitized and no-store", async ({ request }) => {
  const r = await request.get("/api/health"); expect(r.status()).toBe(200);
  const j = await r.json(); expect(j).toHaveProperty("snapshotId"); expect(j).toHaveProperty("freshness");
  expect(JSON.stringify(j)).not.toMatch(/ALPACA|SECRET|PASSWORD|@/);
});
