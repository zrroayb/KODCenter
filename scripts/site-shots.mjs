// Screenshots of the LIVE site (2026-12-10, owner: "can't you see the site?"). The dev sandbox has no
// route to market data, so a GitHub runner opens the real site and takes desktop + phone shots of
// the three screens; the workflow pushes them to the `site-shots` branch for review.
// Usage: node scripts/site-shots.mjs <url> <outDir>
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, devices } from "playwright";

const url = process.argv[2] ?? "https://kodcenter.onrender.com";
const outDir = process.argv[3] ?? "shots";
mkdirSync(outDir, { recursive: true });

const screens = ["Sinyaller", "Grafik", "Geçmiş"];
const log = [];

async function shoot(label, contextOptions) {
  const browser = await chromium.launch();
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  // Which request failed, not only its status (query dropped: symbols and intervals are in the path).
  page.on("response", async (response) => {
    if (response.status() < 400) return;
    const { host, pathname } = new URL(response.url());
    const body = await response.text().catch(() => "");
    errors.push(`${response.status()} ${host}${pathname} ${body.replace(/\s+/g, " ").slice(0, 200)}`);
  });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120_000 });
  // Render may be waking up; then the site loads market data and scans.
  await page.waitForTimeout(45_000);
  for (const name of screens) {
    const tab = page.getByRole("radio", { name }).or(page.getByRole("tab", { name })).or(page.getByRole("button", { name })).first();
    if (await tab.count()) await tab.click().catch(() => undefined);
    await page.waitForTimeout(6_000);
    const file = `${outDir}/${label}-${name}.png`;
    await page.screenshot({ path: file, fullPage: true });
    log.push(`${label} ${name}: ${file}`);
  }
  const text = await page.locator("body").innerText().catch(() => "");
  writeFileSync(`${outDir}/${label}-text.txt`, text);
  log.push(`${label} errors: ${errors.length ? errors.slice(0, 10).join(" | ") : "none"}`);
  await browser.close();
}

await shoot("desktop", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await shoot("phone", { ...devices["iPhone 13"] });
writeFileSync(`${outDir}/log.txt`, `${new Date().toISOString()} ${url}\n${log.join("\n")}\n`);
console.log(log.join("\n"));
