// End-to-end smoke test: signs in as each role, opens every built screen and
// checks the blueprint access rules. Needs the app running (npm run build && npm start)
// and the demo passwords set (npm run db:demo-passwords).
//   BASE_URL=http://localhost:3000 node tests/smoke.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD ?? "Demo@1234";
const OWN_VENDOR = process.env.OWN_VENDOR ?? "V001";       // assigned to MRP001
const OTHER_VENDOR = process.env.OTHER_VENDOR ?? "V011";   // assigned to another MRP

const ACCOUNTS = {
  V001: ["/vendor", "/vendor/production-plan", "/vendor/production-plan?mode=compare&plan=PLAN-2026-12&version=2", "/vendor/fg-l2-mapping", "/vendor/profile", "/vendor/fg-stock?tab=stock", "/vendor/fg-stock?tab=coverage", "/vendor/fg-stock?tab=rolling", "/vendor/l2-stock", "/vendor/kd-stock", "/vendor/checklist", "/vendor/alerts", "/vendor/history", "/vendor/fg-coverage-report", "/vendor/fg-coverage-report?date=2026-12-11"],
  MRP001: ["/mrp", "/mrp/vendors", `/mrp/vendors/${OWN_VENDOR}`, "/mrp/production-plan", "/mrp/production-plan?mode=compare&plan=PLAN-2026-12&version=2", "/mrp/profile",
    "/mrp/coverage-status", `/mrp/coverage-status?vendor=${OWN_VENDOR}`, "/mrp/fg-monitoring", "/mrp/l2-monitoring", "/mrp/kd-monitoring",
    "/mrp/checklist", `/mrp/checklist?vendor=${OWN_VENDOR}&date=2026-12-11`, "/mrp/alerts", "/mrp/alerts?open=1", "/mrp/followups", "/mrp/reports", "/mrp/history?days=30"],
  CHIEF01: ["/chief", "/chief/profile", "/chief/heatmap", "/chief/heatmap?vendor=V005", "/chief/mrp-reports", "/chief/mrp-reports?mrp=MRP001&date=2026-12-11",
    "/chief/consolidated", "/chief/checklist-alerts", "/chief/checklist-alerts?vendor=V005&date=2026-12-11", "/chief/plan-changes", "/chief/power-bi",
    "/chief/management-reports", "/chief/vendor-analysis?days=60", "/chief/archive", "/chief/archive?type=MRP_DAILY&mrp=MRP002"],
  ADMIN01: ["/admin", "/admin/users", "/admin/mrps", "/admin/settings", "/admin/profile", "/admin/roles", "/admin/audit", "/admin/audit?action=SUBMIT"],
  PLAN01: ["/planning", "/planning/vendors", `/planning/vendors/${OTHER_VENDOR}`, "/planning/materials", "/planning/materials?type=KD", "/planning/plants", "/planning/allocations", "/planning/assignments", "/planning/production-plan?date=2026-12-14"],
};

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`); if (!cond) failures++; };

const browser = await chromium.launch({ channel: "chrome" });

async function login(page, id, pw = PASSWORD) {
  await page.goto(`${BASE}/login`);
  await page.fill("#loginId", id);
  await page.fill("#password", pw);
  await page.click("form button");
  if (pw === PASSWORD) await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 }).catch(() => {});
  else await page.locator("p.bg-red-50, .text-red-700").first().waitFor({ timeout: 15000 }).catch(() => {});
}

for (const [id, paths] of Object.entries(ACCOUNTS)) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, id);
  ok(!page.url().endsWith("/login"), `${id} signs in -> ${new URL(page.url()).pathname}`);
  for (const p of paths) {
    const res = await page.goto(BASE + p);
    const h1 = (await page.locator("h1").first().textContent().catch(() => null)) ?? "";
    const body = await page.locator("body").innerText();
    const bad = res.status() >= 400 || /Application error|Internal Server Error|Unhandled Runtime Error/i.test(body);
    ok(!bad && h1.length > 0, `${id} ${p} [${res.status()}] "${h1.trim()}"`);
  }
  ok(errors.length === 0, `${id} no browser errors ${errors.join(" | ")}`);
  await ctx.close();
}

// Scenario 19: MRP opens another MRP's vendor -> access denied.
{
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, "MRP001");
  await page.goto(`${BASE}/mrp/vendors/${OTHER_VENDOR}`);
  const denied = await page.getByText("Access denied").waitFor({ timeout: 10000 }).then(() => true, () => false);
  ok(denied, `MRP001 blocked from ${OTHER_VENDOR} (scenario 19)`);
  // Wrong portal: an MRP opening the Admin portal is sent back to /mrp.
  await page.goto(`${BASE}/admin/users`);
  ok(new URL(page.url()).pathname === "/mrp", "MRP001 opening /admin/users is redirected to /mrp");
  // Plan lines only show MRP001's vendors.
  await page.goto(`${BASE}/mrp/production-plan`);
  await page.getByRole("columnheader", { name: "Vendor", exact: true }).waitFor({ timeout: 10000 }).catch(() => {});
  const vendorCells = await page.locator("tbody tr td:nth-child(3)").allInnerTexts();
  ok(vendorCells.length > 0 && !vendorCells.includes(OTHER_VENDOR), `MRP001 plan view hides ${OTHER_VENDOR}`);
  await ctx.close();
}

// Vendor sees only own data.
{
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, "V001");
  await page.goto(`${BASE}/mrp`);
  ok(new URL(page.url()).pathname === "/vendor", "V001 opening /mrp is redirected to /vendor");
  await ctx.close();
}

// Bad password -> generic error; not signed in.
{
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, "V002", "wrong-password");
  ok((await page.locator("body").innerText()).includes("Invalid user ID or password"), "wrong password shows a generic error");
  await ctx.close();
}

// Signed-out user is sent to /login.
{
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await page.goto(`${BASE}/planning/materials`);
  ok(new URL(page.url()).pathname === "/login", "signed-out user is redirected to /login");
  await ctx.close();
}

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
