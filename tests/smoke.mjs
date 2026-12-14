// End-to-end smoke test: signs in as each role, opens every built screen and
// checks the blueprint access rules. Needs the app running (npm run build && npm start)
// and the demo passwords set (npm run db:demo-passwords).
//   BASE_URL=http://localhost:3000 node tests/smoke.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD ?? "Demo@1234";
const OWN_VENDOR = process.env.OWN_VENDOR ?? "V001";       // assigned to MRP001
const OTHER_VENDOR = process.env.OTHER_VENDOR ?? "V019";   // assigned to another MRP (MRP002)

const ACCOUNTS = {
  V001: ["/vendor", "/vendor/production-plan", "/vendor/production-plan?mode=compare&plan=PLAN-2026-12&version=2", "/vendor/profile", "/vendor/fg-stock", "/vendor/l2-stock", "/vendor/kd-stock", "/vendor/checklist", "/vendor/alerts", "/vendor/history", "/vendor/fg-coverage-report", "/vendor/fg-coverage-report?date=2026-12-11"],
  MRP001: ["/mrp", "/mrp/vendors", `/mrp/vendors/${OWN_VENDOR}`, "/mrp/production-plan", "/mrp/production-plan?mode=compare&plan=PLAN-2026-12&version=2", "/mrp/profile",
    "/mrp/coverage-status", `/mrp/coverage-status?vendor=${OWN_VENDOR}`, "/mrp/fg-monitoring", "/mrp/l2-monitoring", "/mrp/kd-monitoring",
    "/mrp/checklist", `/mrp/checklist?vendor=${OWN_VENDOR}&date=2026-12-11`, "/mrp/alerts", "/mrp/alerts?open=1", "/mrp/followups", "/mrp/reports", "/mrp/history?days=30",
    "/mrp/plan-feasibility", "/mrp/plan-feasibility?plan=change:PCR-2026-12-001"],
  CHIEF01: ["/chief", "/chief/profile", "/chief/heatmap", "/chief/heatmap?vendor=V005", "/chief/mrp-reports", "/chief/mrp-reports?mrp=MRP001&date=2026-12-11", "/chief/mrp-reports?mrp=MRP001&date=2026-12-11&view=report",
    "/chief/consolidated", "/chief/checklist-alerts", "/chief/checklist-alerts?vendor=V005&date=2026-12-11", "/chief/plan-changes", "/chief/power-bi",
    "/chief/management-reports", "/chief/vendor-analysis?days=60", "/chief/fg-coverage", "/chief/mrp-reports/analytics?mrp=MRP002", "/chief/archive", "/chief/archive?type=MRP_DAILY&mrp=MRP002",
    "/chief/heatmap?category=L2&plant=HVF1", "/chief/heatmap?material=100", "/chief/consolidated?vendor=V001", "/chief/plan-changes?change=PCR-2026-12-001",
    ...Array.from({ length: 10 }, (_, i) => `/chief/power-bi?page=${i + 1}`)],
  ADMIN01: ["/admin", "/admin/users", "/admin/users?role=MRP", "/admin/users/MRP001", "/admin/mrps", "/admin/mrps/MRP001", "/admin/settings", "/admin/profile", "/admin/roles", "/admin/audit", "/admin/audit?action=SUBMIT",
    "/admin/vendors", `/admin/vendors/${OTHER_VENDOR}`, "/admin/materials", "/admin/materials?type=KD", "/admin/plants", "/admin/allocations", "/admin/assignments"],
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
  await page.goto(`${BASE}/admin/materials`);
  ok(new URL(page.url()).pathname === "/login", "signed-out user is redirected to /login");
  await ctx.close();
}

// MRP portal: dashboard, vendor monitoring, coverage report, L2, KD and checklist monitoring.
{
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, "MRP001");
  await page.goto(`${BASE}/mrp`);
  const h1 = await page.locator("h1").first().innerText();
  ok(/^Welcome, /.test(h1), `MRP dashboard greets the MRP by name (${h1})`);
  const assigned = Number(((await page.locator("main").innerText()).match(/assigned with (\d+) vendors/) ?? [])[1] ?? 0);
  ok(assigned >= 22, `MRP001 dashboard says assigned with ${assigned} vendors (22 in the demo data)`);
  ok(await page.locator("[data-pie]").count() === 3, "MRP dashboard shows three pie charts");
  ok(await page.locator("main").getByText(/feasibility/i).count() === 0, "feasibility check is not on the MRP dashboard");
  const nav = await page.locator("nav a").allInnerTexts();
  const wantNav = ["Dashboard", "Production Plan", "Plan Feasibility", "Vendor Stock Details", "FG Stock Coverage Monitoring Report", "L2 Sub-Part Monitoring", "KD Part Monitoring",
    "Vendor Monitoring", "Daily Checklist Monitoring", "Alerts & Escalations", "Vendor Follow-up", "Daily Reports", "History & Analytics", "My Profile"];
  ok(JSON.stringify(nav.map((t) => t.trim()).slice(0, wantNav.length)) === JSON.stringify(wantNav), `MRP menu is in the agreed order (${nav.map((t) => t.trim()).join(" | ")})`);
  await page.goto(`${BASE}/mrp/vendors?date=2026-12-11`);
  ok(await page.locator("input[type=date][name=date]").inputValue() === "2026-12-11", "vendor monitoring has a date picker");
  await page.goto(`${BASE}/mrp/reports?date=2026-12-11`);
  ok(await page.locator("[data-criteria]").count() === 1, "daily report shows the criteria on top");
  ok(await page.locator("[data-coverage-status] tbody tr").count() === assigned, "daily report lists every assigned vendor");
  ok(await page.locator("[data-sop]").count() === 1 && await page.locator("[data-signoff]").count() === 1, "daily report has the SOP table and sign-off box");
  ok(Number(await page.locator("[data-total-parts]").innerText()) >= assigned * 12, "total part count is shown");
  await page.goto(`${BASE}/mrp/fg-monitoring?date=2026-12-11`);
  const fgRows = await page.locator("[data-fg-monitor] tbody tr").count();
  ok(fgRows > assigned * 5, `FG coverage monitoring lists every vendor part (${fgRows})`);
  ok(await page.locator("[data-fg-monitor] [data-colour=RED], [data-fg-monitor] [data-colour=ORANGE], [data-fg-monitor] [data-colour=GREEN]").count() > 0, "FG coverage days are coloured against the norm");
  await page.goto(`${BASE}/mrp/fg-monitoring?date=2026-12-11&vendor=${OWN_VENDOR}`);
  const own = await page.locator("[data-fg-monitor] tbody tr").evaluateAll((trs) => trs.map((t) => t.getAttribute("data-vendor")));
  ok(own.length > 0 && own.every((c) => c === OWN_VENDOR), "picking a vendor shows only their FG coverage report");
  await page.goto(`${BASE}/mrp/coverage-status?date=2026-12-11`);
  const sdRows = page.locator("[data-stock-details] tbody tr");
  const sdVendors = new Set(await sdRows.evaluateAll((trs) => trs.map((t) => t.getAttribute("data-vendor"))));
  const noFg = await page.locator("[data-no-fg] [data-vendor]").count();
  ok(sdVendors.size + noFg === assigned, `vendor FG stock details covers every assigned vendor (${sdVendors.size} with FG, ${noFg} KD only)`);
  ok(await page.locator("[data-stock-details] th").count() === 14 + 11 + 3, "vendor FG stock details has the vendor portal columns (D+0..D+10)");
  await page.goto(`${BASE}/mrp/coverage-status?date=2026-12-11&plant=HVF2`);
  const sdPlants = await page.locator("[data-stock-details] tbody tr td:nth-child(4)").allInnerTexts();
  ok(sdPlants.length > 0 && sdPlants.every((t) => t.trim() === "HVF2"), "plant filter on vendor FG stock details shows only HVF2");
  for (const path of ["fg-monitoring", "coverage-status", "l2-monitoring", "kd-monitoring"]) {
    await page.goto(`${BASE}/mrp/${path}`);
    const opts = await page.locator("[data-plant-select] option").allInnerTexts();
    ok(opts.includes("HVF1") && opts.includes("HVF2"), `${path} has a plant drop-down (${opts.join(", ")})`);
  }
  await page.goto(`${BASE}/mrp/reports`);
  const notRep = await page.locator("[data-coverage-status] tbody td", { hasText: "Not reported" }).count();
  const repRows = await page.locator("[data-coverage-status] tbody tr").count();
  ok(notRep < repRows, `daily report on the default date shows FG coverage D+N (${notRep} of ${repRows} rows not reported)`);
  await page.goto(`${BASE}/mrp/fg-monitoring?date=2026-12-11`);
  const villages = await page.locator("[data-fg-monitor] tbody tr td:nth-child(10)").allInnerTexts();
  ok(villages.length > 0 && villages.every((t) => t.trim() !== "" && t.trim() !== "—"), "FG coverage monitoring fills the village for every row");
  await page.goto(`${BASE}/mrp/history`);
  ok(await page.locator("[data-bar-chart]").count() >= 2 && await page.locator("[data-pie]").count() >= 1, "history & analytics shows bar and pie charts");
  await page.goto(`${BASE}/mrp/followups`);
  ok(await page.locator("[data-followup-form] button", { hasText: "Send e-mail" }).count() === 1, "vendor follow-up is by e-mail with a Send e-mail button");
  ok(await page.getByText("Follow-up by").count() === 0, "follow-up has no call / meeting option");
  if (process.env.SEND_TEST_EMAIL === "1") {
    await page.goto(`${BASE}/mrp/followups?vendor=${OWN_VENDOR}&category=COVERAGE`);
    await page.waitForLoadState("networkidle");
    await page.locator("[data-followup-form] button", { hasText: "Send e-mail" }).click();
    const msg = await page.locator("[data-followup-form] [role=status], [data-followup-form] [role=alert]").first().innerText({ timeout: 15000 }).catch(() => "");
    ok(/E-mail sent/.test(msg), `Send e-mail sends the follow-up (${msg})`);
  }
  await page.goto(`${BASE}/mrp/l2-monitoring?date=2026-12-11`);
  ok(await page.locator("[data-l2-monitor] th").count() === 21, "L2 monitoring shows every vendor field");
  await page.goto(`${BASE}/mrp/kd-monitoring`);
  const kdOpts = await page.locator("[data-kd-vendors] option").count();
  ok(kdOpts > 1 && kdOpts - 1 <= assigned, `KD vendor list holds only vendors with KD parts (${kdOpts - 1})`);
  ok(await page.locator("[data-kd-monitor] tbody tr").count() > 0, "KD monitoring lists sub-part lines");
  ok(await page.locator("[data-band=GREY]").count() === 0, "KD monitoring uses no grey");
  await page.goto(`${BASE}/mrp/checklist?date=2026-12-11`);
  ok(await page.locator("[data-today-status] tbody tr").count() === assigned, "checklist monitoring shows the day's status per vendor");
  ok(await page.locator("[data-today-status] th", { hasText: "Alert e-mail" }).count() === 1, "checklist monitoring shows the alert e-mail status per vendor");
  ok(await page.getByText("Red points today").count() === 0 && await page.getByText("Timing rules").count() === 0, "red points KPI and timing rules removed");
  await ctx.close();
}

// Every MRP looks after 22 vendors.
for (const id of ["MRP002", "MRP003"]) {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, id);
  await page.goto(`${BASE}/mrp`);
  const n = Number(((await page.locator("main").innerText()).match(/assigned with (\d+) vendors/) ?? [])[1] ?? 0);
  ok(n === 22, `${id} is assigned with 22 vendors (${n})`);
  await ctx.close();
}

// Plan Feasibility (MRP) and Plan Change Upload (Planning).
{
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, "MRP001");
  await page.goto(`${BASE}/mrp/plan-feasibility?plan=change:PCR-2026-12-001`);
  ok(await page.locator("[data-feasibility-kpis] > *").count() === 7, "Plan Feasibility shows the 7 KPIs");
  ok(await page.locator("[data-feasibility-parts] tbody tr").count() > 0, "Plan Feasibility lists the changed parts with D+0 to D+5");
  ok(await page.locator("[data-feasibility-parts] thead th", { hasText: "D+5" }).count() === 1, "Plan Feasibility shows days up to D+5");
  ok(await page.locator("[data-check-upload] input[type=file]").count() === 1, "Plan Feasibility has the plan change upload");
  for (const [href, what] of [["/mrp/plan-feasibility/pdf?plan=change:PCR-2026-12-001", "feasibility report"], ["/mrp/reports/pdf", "daily report"]]) {
    const r = await ctx.request.get(BASE + href);
    const body = await r.body();
    ok(r.status() === 200 && (r.headers()["content-type"] ?? "").includes("application/pdf") && body.subarray(0, 5).toString() === "%PDF-", `${what} downloads as a PDF`);
  }
  await ctx.close();
  const ctx2 = await browser.newContext(); const page2 = await ctx2.newPage();
  const gone = await page2.goto(`${BASE}/planning`);
  ok(gone.status() === 404, "the Planning portal no longer exists");
  await login(page2, "PLAN01");
  ok((await page2.locator("body").innerText()).includes("No active role"), "the old Planning sign-in has no portal");
  await ctx2.close();
}

// Chief MRP portal: department reporting, escalations at 10:31 only, exports, management report.
{
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, "CHIEF01");
  await page.goto(`${BASE}/chief`);
  ok(await page.locator("[data-chief-kpis] > *").count() === 10, "Chief dashboard shows the 10 KPIs");
  for (const kind of ["management", "consolidated", "mrp-daily&mrp=MRP001", "plan-change&change=PCR-2026-12-001", "vendor-analysis&days=30", "mrp-analytics&mrp=MRP001&days=14", "fg-coverage", "dashboard", "mrp-list", "checklist", "heatmap", "analytics"]) {
    const r = await ctx.request.get(`${BASE}/chief/pdf?kind=${kind}`);
    const body = await r.body();
    ok(r.status() === 200 && body.subarray(0, 5).toString() === "%PDF-", `Chief ${kind.split("&")[0]} report downloads as a PDF`);
  }
  ok(await page.locator("[data-mrp-status] tbody tr").count() === 9, "Chief dashboard lists the 9 MRPs' report status");
  await page.goto(`${BASE}/chief/consolidated?date=2026-12-11`);
  const vend = await page.locator("[data-consolidated-vendors] tbody tr").count();
  const codes = await page.locator("[data-consolidated-vendors] tbody tr td:nth-child(2)").allInnerTexts();
  ok(vend >= 198 && new Set(codes).size === vend, `consolidated vendor coverage has one row per vendor (${vend})`);
  ok(await page.locator("[data-mrp-compare] tbody tr").count() === 9, "consolidated report compares the 9 MRPs");
  ok(await page.locator("[data-parameter-compare] tbody tr").count() === 15, "consolidated report compares the 15 checklist parameters");
  const csv = await page.request.get(`${BASE}/chief/export?kind=vendors&date=2026-12-11`);
  ok(csv.ok() && (csv.headers()["content-type"] ?? "").includes("text/csv") && (await csv.text()).split("\n").length > 60, "vendor table downloads as Excel (CSV)");
  const risks = await page.request.get(`${BASE}/chief/export?kind=risks&date=2026-12-11&mrp=MRP001`);
  ok(risks.ok() && (await risks.text()).includes("Material No"), "material risk summary downloads as Excel (CSV)");
  await page.goto(`${BASE}/chief/checklist-alerts?date=2026-12-11`);
  ok(await page.locator("[data-ck-status] tbody tr").count() === vend, "checklist alerts list every vendor's status for the day");
  ok(await page.locator("[data-ck-matrix] thead th").count() === 18, "checklist alerts show the 14-day matrix");
  const esc = await page.locator("[data-chief-escalations]").innerText();
  ok(esc.includes("10:31") && !/10:01 alert/i.test(esc), "Chief receives only 10:31 escalations");
  await page.goto(`${BASE}/chief/heatmap?date=2026-12-11&category=FG_COVERAGE`);
  ok(await page.locator("[data-heat-vendors] tbody tr").count() > 0, "heatmap filters by risk category");
  const src = page.locator("[data-heat-parts] tbody tr a", { hasText: "Open" }).first();
  ok(await src.count() === 1, "heatmap lists part-level risks with a link to the source");
  if (await src.count()) { await src.click(); await page.waitForURL(/\/chief\/consolidated/); ok(page.url().includes("vendor="), "heatmap cell opens the source report"); }
  await page.goto(`${BASE}/chief/plan-changes?change=PCR-2026-12-001`);
  ok(await page.locator("[data-plan-change-kpis] > *").count() === 6, "plan change report shows affected plants, shops, vendors, materials");
  ok(await page.getByRole("button", { name: "Request further investigation" }).count() > 0, "plan change review offers further investigation");
  await page.goto(`${BASE}/chief/power-bi?page=7`);
  ok(await page.locator("[data-bi-pages] a").count() === 10, "Power BI analytics has 10 pages");
  await page.goto(`${BASE}/chief/management-reports?date=2026-12-11`);
  ok(await page.locator("[data-mgmt-section]").count() === 12, "management report has sections A to L");
  const mg = await page.request.get(`${BASE}/chief/export?kind=management&date=2026-12-11`);
  ok(mg.ok() && (await mg.text()).includes("L Conclusion"), "management report downloads as Excel (CSV)");
  await page.goto(`${BASE}/chief/fg-coverage`);
  await page.waitForURL(/\/chief\/consolidated/);
  ok(await page.locator("[data-dept-overview]").count() === 1 && await page.locator("[data-mrp-compare]").count() === 1, "the FG coverage report opens inside the consolidated MRP report");
  ok(await page.locator("[data-fgc-kpis]").count() === 1 && await page.locator("[data-fgc-mrp] tbody tr").count() > 1 && await page.locator("[data-fgc-matrix] tbody tr").count() > 5, "consolidated FG coverage report shows KPIs, MRP-wise status and the coverage matrix");
  await page.goto(`${BASE}/chief/vendor-analysis`);
  ok(await page.getByText(/worst first/i).count() === 0 && await page.locator("[data-vendor-observations] li").count() > 0, "vendor analysis is descriptive, with no ranking");
  for (const u of ["/chief", "/chief/mrp-reports", "/chief/consolidated", "/chief/checklist-alerts", "/chief/heatmap", "/chief/plan-changes", "/chief/power-bi", "/chief/management-reports", "/chief/vendor-analysis"]) {
    await page.goto(`${BASE}${u}`);
    ok(await page.locator('[data-export] a[href^="/chief/pdf"]').count() > 0, `${u} has a Download PDF button`);
  }
  await page.goto(`${BASE}/chief/mrp-reports`);
  ok(await page.locator("[data-mrp-row]").count() > 1 && await page.locator("[data-mrp-counts]").count() === await page.locator("[data-mrp-row]").count() && await page.locator("[data-pie]").count() > 1 && await page.locator("form select[name=mrp]").count() === 1, "Individual MRP Reports has date and MRP filters and lists every MRP with vendor and part counts and pies");
  await page.selectOption("form select[name=mrp]", "MRP002");
  await page.click("form:has(select[name=mrp]) button");
  await page.waitForSelector("[data-mrp-analytics=MRP002]");
  ok(await page.locator("[data-coverage-kpis]").count() === 1, "choosing an MRP in the dropdown shows its analytics");
  await page.goto(`${BASE}/chief/heatmap`);
  const hh = (await page.locator("[data-heat-vendors] thead th").allInnerTexts()).map((h) => h.trim().toLowerCase());
  ok(hh[hh.length - 1] === "overall" && hh[hh.length - 2] === "checklist" && hh.some((h) => /l2 sub-parts/.test(h)) && !hh.some((h) => /stock-out|rolling plan/.test(h)), "heatmap columns: FG coverage, critical hours, L2, KD, checklist, then overall");
  ok(/^\d+( \((D\+\d+|\d+h|\d+%)\))?$/.test((await page.locator("[data-heat-vendors] tbody tr").first().locator("td").nth(2).innerText()).trim()), "heatmap cells show the count with D+N in brackets");
  await page.goto(`${BASE}/chief/mrp-reports`);
  await page.locator("[data-mrp-analytics-links] a", { hasText: "View analytics" }).first().click();
  await page.waitForSelector("[data-mrp-analytics]");
  ok(await page.locator("[data-coverage-kpis]").count() === 1 && await page.locator("[data-coverage-matrix] tbody tr").count() > 1 && await page.locator("[data-mrp-kpis]").count() === 1, "clicking an MRP opens its analytics (coverage report, updates, parameters, L2, KD)");
  await page.goto(`${BASE}/chief/vendor-analysis`);
  ok(await page.locator("[data-coverage-trend] tbody tr").count() > 0 && await page.locator("[data-vendor-kpis]").count() === 1, "vendor analysis shows KPIs and the FG coverage trend");
  await ctx.close();
}

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
