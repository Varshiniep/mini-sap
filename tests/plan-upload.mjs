// Production plan screen + upload test. WRITES to the database (creates PLAN-2027-01 on first run).
// Run against the mock database with the dev server up:
//   BASE_URL=http://localhost:3000 PLAN_FILE=../schema/v5.1/Mock_Production_Plan_Jan2027.xlsx node tests/plan-upload.mjs
import "dotenv/config";
import { chromium } from "playwright";
import path from "node:path";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD ?? "Demo@1234";
const PLAN_FILE = path.resolve(process.env.PLAN_FILE ?? "../schema/v5.1/Mock_Production_Plan_Jan2027.xlsx");
const BAD_FILE = path.resolve("tests/fixtures/plan_with_errors.xlsx");

let failures = 0;
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) failures++; };

const browser = await chromium.launch({ channel: "chrome" });
async function session(id) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill("#loginId", id);
  await page.fill("#password", PASSWORD);
  await page.click("form button");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return { ctx, page };
}

// Vendors and MRPs: view only.
for (const [id, home] of [["V001", "/vendor"], ["MRP001", "/mrp"]]) {
  const { ctx, page } = await session(id);
  await page.goto(`${BASE}${home}/production-plan`);
  await page.getByRole("heading", { name: "Production Plan" }).waitFor();
  ok(await page.getByText("Upload plan from Excel").count() === 0, `${id}: no upload button on the Production Plan screen`);
  ok(await page.locator('input[type="file"]').count() === 0, `${id}: no file input on the Production Plan screen`);
  await page.goto(`${BASE}/planning/production-plan/upload`);
  await page.waitForLoadState("networkidle");
  ok(!new URL(page.url()).pathname.startsWith("/planning"), `${id}: upload page redirects away (${new URL(page.url()).pathname})`);
  await ctx.close();
}

const { ctx, page } = await session("PLAN01");
await page.goto(`${BASE}/planning/production-plan`);
ok(await page.getByRole("link", { name: "Upload plan from Excel" }).count() === 1, "PLAN01: upload button on the Production Plan screen");
await page.goto(`${BASE}/planning/production-plan/upload`);
await page.getByRole("heading", { name: "Upload Production Plan" }).waitFor();

async function upload(file, reason = "") {
  await page.setInputFiles('input[name="file"]', file);
  await page.fill('input[name="reason"]', reason);
  await page.getByRole("button", { name: "Upload and publish" }).click();
  await page.getByRole("button", { name: /Checking and publishing/ }).waitFor({ timeout: 10_000 }).catch(() => {});
  await page.getByRole("button", { name: "Upload and publish" }).waitFor({ timeout: 120_000 });
  const box = page.locator('[role="status"], [role="alert"]').filter({ hasText: /rows|Nothing|already|published/ });
  await box.first().waitFor({ timeout: 120_000 });
  const text = await box.first().innerText();
  return text;
}

let t = await upload(BAD_FILE);
ok(/Nothing was published: 11 of 12 rows/.test(t), "file with errors: nothing published, 11 of 12 rows flagged");
for (const want of ["Same date, plant, shop and material as row 2", "999999 is not in the material master", "Required Date is missing or not a date",
  'Shop "Body Shop" is not a shop of plant HVF3', 'Shop "Paint Shop" is not a shop of plant HVF1', "cannot be negative", "outside the plan month 2027-01",
  "S.No is missing", "Part Description is missing", "S.No 1 is repeated", "4-Hour Plan 70 is more than the Requirement Qty 60"]) {
  ok(t.includes(want), `error listed: ${want}`);
}

t = await upload(PLAN_FILE);
const first = /PLAN-2027-01 v1 is published/.test(t);
ok(first || /PLAN-2027-01 already exists/.test(t), `mock plan upload: ${t.split("\n")[0]}`);
if (first) ok(/12431 rows became 12462 plan lines and 74772 4-hour slot quantities/.test(t), "12,431 rows (31 days) became 12,462 plan lines and 74,772 4-hour slot quantities (100251 split 60/40)");

t = await upload(PLAN_FILE);
ok(/already exists .*revision reason/.test(t), "same month again without a reason is refused");
t = await upload(PLAN_FILE, "Re-upload test");
ok(/This exact file is already the active version/.test(t), "same file again is refused (nothing changed)");
ok(await page.getByRole("cell", { name: "Mock_Production_Plan_Jan2027.xlsx" }).count() > 0, "upload shows in Recent plan uploads");

// Optional: a changed copy of the plan publishes the next version (old one kept as SUPERSEDED).
if (process.env.PLAN_REVISION_FILE) {
  t = await upload(path.resolve(process.env.PLAN_REVISION_FILE), "Test revision: schedule change");
  ok(/PLAN-2027-01 v\d+ is published/.test(t), `revision upload: ${t.split("\n")[0]}`);
  await page.goto(`${BASE}/planning/production-plan?plan=PLAN-2027-01&mode=compare`);
  ok(await page.getByText(/Showing requirement changes from version/).waitFor({ timeout: 30_000 }).then(() => true, () => false), "compare versions shows the change");
}

await page.goto(`${BASE}/planning/production-plan?month=2027-01`);
ok(await page.getByRole("columnheader", { name: "Three-day plan" }).isVisible(), "planning sees the January plan with the three-day plan column");
ok(await page.getByRole("link", { name: "4-hour plan" }).count() === 0, "no separate 4-hour plan tab");
ok(/^\d{6}$/.test((await page.locator("tbody tr td:nth-child(6)").first().innerText()).trim()), "material numbers are 6 digits");
await ctx.close();

{
  const { ctx, page } = await session("V001");
  await page.goto(`${BASE}/vendor/production-plan`);
  await page.getByRole("heading", { name: "Production Plan" }).waitFor();
  for (const h of ["S.No", "Required date", "Plant", "Shop", "Material", "Part description", "Three-day plan", "4-hour plan", "D+0", "D+9"]) {
    ok(await page.getByRole("columnheader", { name: h, exact: true }).count() === 1, `vendor plan column: ${h}`);
  }
  ok(await page.getByRole("columnheader", { name: "Vendor", exact: true }).count() === 0, "vendor plan has no Vendor column");
  ok(await page.getByRole("button", { name: "Apply" }).count() === 0 && await page.getByText("Revision reason").count() === 0, "old filter bar and plan/version cards are gone");
  ok(await page.getByRole("combobox").count() === 1, "only the Period dropdown is left");
  await page.goto(`${BASE}/vendor/production-plan?month=2027-01`);
  await page.getByRole("heading", { name: "Production Plan" }).waitFor();
  ok(await page.getByRole("combobox").inputValue() === "2027-01", "vendor V001 can pick January 2027");
  ok(await page.locator("tbody tr").count() > 0, "vendor sees its own plan lines");
  ok(await page.getByText("View only.").isVisible(), "vendor screen says view only");
  await ctx.close();
}

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll plan upload checks passed");
process.exit(failures ? 1 : 0);
