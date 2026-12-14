// Phase 4 data-entry test. WRITES to the database (new submission versions;
// nothing existing is changed). Run against a disposable mock database.
//   BASE_URL=http://localhost:3000 node tests/vendor-entry.mjs
// Env: LATE_VENDOR (vendor for the FG stock checks, default V023), LATE_CHECKLIST_VENDOR (no checklist sent today),
//      FOREIGN_ALLOC (an allocation id belonging to a different vendor).
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD ?? "Demo@1234";
const LATE_VENDOR = process.env.LATE_VENDOR ?? "V023";
const FOREIGN_ALLOC = process.env.FOREIGN_ALLOC;

const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
let failures = 0;
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) failures++; };
const browser = await chromium.launch({ channel: "chrome" });

async function session(id) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`${BASE}/login`);
  await page.fill("#loginId", id);
  await page.fill("#password", PASSWORD);
  await page.click("form button");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return { ctx, page };
}

async function submit(page, label) {
  const sel = "form [role=status], form [role=alert]";
  const before = await page.locator(sel).first().getAttribute("data-at", { timeout: 500 }).catch(() => null);
  await page.getByRole("button", { name: label }).click();
  // Wait for a NEW result message (each server response carries a fresh timestamp).
  await page.waitForFunction(([s, b]) => { const e = document.querySelector(s); return e && e.getAttribute("data-at") !== b; }, [sel, before], { timeout: 15000 });
  return page.locator(sel).first().innerText();
}

// --- KD Part Stock Availability: only for vendors that supply KD parts, weekly (Monday).
{
  const { ctx, page } = await session("V001");   // mostly LP parts, a few KD parts
  ok((await page.locator('aside a[href="/vendor/kd-stock"]').count()) === 1, "vendor with LP and KD parts sees the KD menu entry");
  await page.goto(`${BASE}/vendor/kd-stock`);
  ok(!/do not supply any KD parts/.test(await page.locator("main").innerText()) && (await page.locator("table").count()) > 0, "vendor with LP and KD parts: KD parts to update");
  await ctx.close();
}
{
  const { ctx, page } = await session("V026");   // KD vendor
  ok((await page.locator('aside a[href="/vendor/kd-stock"]').count()) === 1, "KD vendor sees the KD menu entry");
  await page.goto(`${BASE}/vendor/kd-stock`);
  ok(/Week of /.test(await page.locator("[data-report-date]").innerText()), "page shows the KD week in the corner");
  const srcs = await page.locator("tbody tr[data-sub]").evaluateAll((rs) => rs.length);
  ok(srcs > 0, `KD vendor has KD lines (${srcs})`);
  const head = (await page.locator("thead").innerText()).replace(/\s+/g, " ").toUpperCase();
  ok(["S.NO", "MODEL CODE", "VENDOR", "HMI END ITEM", "SUB PART", "PART NAME", "PART NUMBER", "SUB PART ORIGIN", "TRANSIT TIME", "SUB PART STOCK", "COVERAGE DAYS", "IN TRANSIT QTY", "ETA DATE TO CHENNAI", "ROUTE TO CHENNAI", "REMARKS", "UPDATED ON"].every((c) => head.includes(c)), `KD columns like the sheet: ${head}`);
  const row = page.locator("tbody tr[data-sub]").first();
  ok(/Prime Industries/.test(await row.innerText()) && /Korea|China|Japan/.test(await row.innerText()) && /→ Chennai/.test(await row.innerText()), "mock line shows vendor, origin and route");
  const tick = row.locator("input[type=checkbox]");
  await row.locator('input[name^="stock."]').fill("278170");
  await row.locator('input[name^="days."]').fill("46");
  await row.locator('input[name^="transit."]').fill("68318");
  await row.locator('input[name^="eta."]').fill("");
  ok(!(await tick.isChecked()), "no tick while goods in transit have no ETA");
  await row.locator('input[name^="eta."]').fill("31/02/2026");
  ok(!(await tick.isChecked()), "an impossible date is not accepted");
  await row.locator('input[name^="eta."]').fill("08/12/2026, 19/12/2026");
  ok(await tick.isChecked(), "row ticks itself with stock, coverage days, transit and ETA");
  if (await page.locator("#delayReason").isVisible()) await page.fill("#delayReason", "Customs clearance delayed the count");
  let m = await submit(page, "Submit KD stock");
  ok(/KD stock submitted/.test(m), `KD saved: "${m}"`);
  await page.reload();
  const row2 = page.locator("tbody tr[data-sub]").first();
  ok((await row2.locator('input[name^="eta."]').inputValue()) === "08/12/2026, 19/12/2026" && (await row2.locator("input[type=checkbox]").isChecked()), "saved ETA dates shown again, still ticked");
  ok(/\d{2}:\d{2}:\d{2}/.test(await row2.locator("td").nth(-2).innerText()), "Updated on fills in");

  const sub = `Clip Nut M6 ${String(Date.now()).slice(-5)}`;
  await page.selectOption('select[name="end"]', { index: 1 });
  await page.fill('input[name="model"]', "SU2i FL");
  await page.fill('input[name="subname"]', sub);
  await page.fill('input[name="origin"]', "Korea");
  await page.fill('input[name="transitdays"]', "24");
  await page.fill('input[name="route"]', "Korea → Incheon → Chennai");
  await page.getByRole("button", { name: "Add sub-part" }).click();
  await page.getByText(`${sub} added for`).waitFor({ timeout: 15000 });
  ok((await page.locator(`tbody tr[data-sub="${sub}"]`).count()) === 1, "typed sub-part appears in the table");
  await ctx.close();
}

// --- FG Stock Details: one combined table; every update is a new version.
async function fillDelayIfShown(page) {
  if (await page.locator("#delayReason").isVisible()) await page.fill("#delayReason", "Stock count took longer today");
}
{
  const { ctx, page } = await session(LATE_VENDOR);
  await page.goto(`${BASE}/vendor/fg-stock`);
  await page.locator('input[name^="hmi."]').first().fill("120");
  await page.locator('input[name^="transit."]').first().fill("50");
  await fillDelayIfShown(page);
  let m = await submit(page, "Submit FG stock details");
  const v1 = Number(/fg stock v(\d+)/.exec(m)?.[1]);
  ok(v1 >= 1, `FG stock accepted: "${m}"`);
  await page.reload();
  await page.locator('input[name^="hmi."]').first().fill("130");
  m = await submit(page, "Submit FG stock details");
  ok(new RegExp(`fg stock v${v1 + 1}`).test(m), `second update kept as v${v1 + 1} (scenario 20): "${m}"`);
  await page.goto(`${BASE}/vendor/history?module=FG_STOCK&date=${TODAY}`);
  ok((await page.locator("tbody tr").count()) >= 2, "history shows both versions");
  await page.locator("tbody tr a").first().click();
  await page.getByText("Revision").waitFor();
  ok((await page.locator("body").innerText()).includes(`previous v${v1}`), "latest detail links to the previous version");

  // Scenario 16: a material allocated to another vendor is rejected.
  if (FOREIGN_ALLOC) {
    await page.goto(`${BASE}/vendor/fg-stock`);
    await page.evaluate((id) => {
      const i = document.createElement("input"); i.type = "hidden"; i.name = `hmi.${id}`; i.value = "10";
      document.querySelector('input[name^="hmi."]').form.appendChild(i);
    }, FOREIGN_ALLOC);
    await page.locator('input[name^="hmi."]:not([type=hidden])').first().fill("1");
    m = await submit(page, "Submit FG stock details");
    ok(/not allocated/.test(m), `foreign allocation rejected (scenario 16): "${m}"`);
  }
  await ctx.close();
}

// --- FG Stock Details layout, red cell + remark, auto tick, timestamp (V001).
{
  const { ctx, page } = await session("V001");
  await page.goto(`${BASE}/vendor/fg-stock`);
  const head = (await page.locator("thead").innerText()).replace(/\s+/g, " ").toUpperCase();
  const cols = ["S.NO", "DATE", "PLANT", "SHOP", "MATERIAL NO", "MATERIAL DESCRIPTION", "3-DAY PLAN", "4-HOUR PLAN", "HMI STOCK", "VENDOR WH", "T1 VENDOR", "VENDOR TRANSIT", "T1 TRANSIT", "D+0", "D+10", "STOCK COVERAGE DAYS", "CREATED ON", "CHANGED ON"];
  const order = cols.map((c) => head.indexOf(c));
  ok(order.every((i, j) => i >= 0 && (j === 0 || i > order[j - 1])), `columns in the asked order: ${head}`);
  ok(!/REMARKS/.test(head), "no general remarks column");
  ok(!(await page.getByText("A. Actual FG Stock").count()) && !(await page.getByText("C. Four-Hour Rolling Plan").count()), "A/B/C tabs are gone");

  const row = page.locator("tbody tr[data-material]").first();
  const mat = await row.getAttribute("data-material");
  for (const f of ["hmi", "wh", "t1", "transit", "t1transit"]) await row.locator(`input[name^="${f}."]`).fill("100");
  const days = row.locator('input[name^="d"][placeholder]');
  const nDays = await days.count();
  for (let k = 0; k < nDays; k++) await days.nth(k).fill(await days.nth(k).getAttribute("placeholder"));
  const tick = row.locator('input[type=checkbox]');
  await row.locator('input[name^="days."]').fill("");
  ok(!(await tick.isChecked()), "no tick while stock coverage days is empty");
  await row.locator('input[name^="days."]').fill("5.5");
  ok(/whole days only/.test(await row.innerText()), "coverage days must be whole days");
  await row.locator('input[name^="days."]').fill("5");
  ok(/covered for 5 days/.test(await row.innerText()), "shows covered for 5 days");
  ok(await tick.isChecked(), `${mat}: tick appears by itself when every box is filled`);

  const cell = days.nth(1);
  const req = Number(await cell.getAttribute("placeholder"));
  await cell.fill(String(Math.max(0, req - 5)));
  ok(/border-red-500/.test(await cell.getAttribute("class")), "a value below the plan turns the box red");
  const remark = row.locator('input[name^="remark"]');
  ok((await remark.count()) === 1 && (await remark.getAttribute("required")) !== null, "a required remark box appears for that day only");
  await remark.fill(""); // a remark saved by an earlier run is shown again
  ok(!(await tick.isChecked()), "tick clears while the remark is missing");

  // The server refuses it too (browser check removed).
  await remark.evaluate((e) => e.removeAttribute("required"));
  await fillDelayIfShown(page);
  let m = await submit(page, "Submit FG stock details");
  ok(/below the plan requirement/.test(m), `server refuses a short day without a remark: "${m}"`);

  await remark.fill("Die maintenance on line 2");
  ok(await tick.isChecked(), "tick returns once the remark is entered");
  m = await submit(page, "Submit FG stock details");
  ok(/fg stock v\d+.*fg coverage v\d+.*rolling plan v\d+/.test(m), `one submit saves stock, coverage and the 4-hour plan: "${m}"`);

  await page.reload();
  const row2 = page.locator(`tbody tr[data-material="${mat}"]`).first();
  ok((await row2.locator('input[name^="remark"]').inputValue()) === "Die maintenance on line 2", "saved remark is shown again");
  ok(await row2.locator('input[type=checkbox]').isChecked(), "saved complete row stays ticked");
  const stamp = /\d{2} \w{3} \d{4}, \d{2}:\d{2}/;
  ok(stamp.test(await row2.locator("td").nth(-3).innerText()), "Created on is filled in");
  ok((await row2.locator('input[name^="days."]').inputValue()) === "5", "saved coverage days shown again");
  // Change one value and save: Changed on fills in.
  await row2.locator('input[name^="hmi."]').fill("101");
  m = await submit(page, "Submit FG stock details");
  await page.reload();
  const row3 = page.locator(`tbody tr[data-material="${mat}"]`).first();
  ok(stamp.test(await row3.locator("td").nth(-2).innerText()), `Changed on fills in after an update: "${await row3.locator("td").nth(-2).innerText()}"`);
  await page.goto(`${BASE}/vendor/history?module=FG_COVERAGE&date=${TODAY}`);
  ok((await page.locator("tbody tr").count()) >= 1, "coverage version shows in history");

  // L2 Sub-Part Stock Availability: mapping + entry in one table, vendor can add a sub-part by typing.
  await page.goto(`${BASE}/vendor/fg-l2-mapping`);
  await page.waitForURL(/\/vendor\/l2-stock/, { timeout: 15000 }).catch(() => {});
  ok(new URL(page.url()).pathname === "/vendor/l2-stock", "old FG-to-L2 Mapping link opens the combined L2 page");
  ok(!(await page.getByRole("link", { name: "FG-to-L2 Mapping" }).count()), "FG-to-L2 Mapping is gone from the menu");
  const l2head = (await page.locator("thead").innerText()).replace(/\s+/g, " ").toUpperCase();
  ok(["FG MATERIAL NO", "L2 PART NO", "L2 DESCRIPTION", "USAGE / FG", "SUB-VENDOR", "LOCATION", "SOURCE", "REQUIRED QTY", "AVAILABLE STOCK", "TRANSIT", "COVERAGE DAYS", "UPDATED ON"].every((c) => l2head.includes(c)), `mapping and stock columns together: ${l2head}`);
  const newL2 = `29${String(Date.now()).slice(-4)}`;
  await page.selectOption('select[name="fg"]', { index: 1 });
  await page.fill('input[name="l2no"]', newL2);
  await page.fill('input[name="l2name"]', "Clip Retainer Nylon 6mm");
  await page.fill('input[name="usage"]', "4");
  await page.fill('input[name="svname"]', "Sree Plastics Test");
  await page.fill('input[name="svloc"]', "Ambattur, Chennai");
  await page.getByRole("button", { name: "Add sub-part" }).click();
  await page.getByText(`${newL2} added for`).waitFor({ timeout: 15000 });
  const l2row = page.locator(`tbody tr[data-l2="${newL2}"]`);
  ok((await l2row.count()) === 1 && /Clip Retainer Nylon 6mm/.test(await l2row.innerText()), "typed sub-part appears in the table");
  await page.getByRole("button", { name: "Add sub-part" }).waitFor();
  await page.selectOption('select[name="fg"]', { index: 1 });
  await page.fill('input[name="l2no"]', newL2); await page.fill('input[name="l2name"]', "x"); await page.fill('input[name="svname"]', "Sree Plastics Test");
  await page.getByRole("button", { name: "Add sub-part" }).click();
  await page.getByText("is already listed").waitFor({ timeout: 15000 });
  ok(true, "the same sub-part cannot be added twice");

  const l2tick = l2row.locator("input[type=checkbox]");
  await l2row.locator('input[name^="req."]').fill("500");
  await l2row.locator('input[name^="avail."]').fill("300");
  await l2row.locator('input[name^="transit."]').fill("50");
  await l2row.locator('input[name^="days."]').fill("3");
  ok(/short 200/.test(await l2row.innerText()) && /border-red-500/.test(await l2row.locator('input[name^="avail."]').getAttribute("class")), "available below required turns red, short 200");
  ok(!(await l2tick.isChecked()), "no tick until replenishment date and qty are given");
  await l2row.locator('input[name^="expdate."]').fill("2026-12-15");
  await l2row.locator('input[name^="expqty."]').fill("250");
  ok(await l2tick.isChecked(), "row ticks itself when complete");
  // Rows saved earlier today with a shortfall also need their replenishment details.
  for (const r of await page.locator("tbody tr[data-l2]").all()) {
    const d = r.locator('input[name^="expdate."]');
    if ((await d.getAttribute("required")) !== null && !(await d.inputValue())) {
      await d.fill("2026-12-16");
      if (!(await r.locator('input[name^="expqty."]').inputValue())) await r.locator('input[name^="expqty."]').fill("100");
    }
  }
  m = await submit(page, "Submit L2 availability");
  ok(/L2 availability submitted/.test(m), `L2: "${m}"`);
  await page.reload();
  const l2row2 = page.locator(`tbody tr[data-l2="${newL2}"]`);
  ok((await l2row2.locator('input[name^="avail."]').inputValue()) === "300" && (await l2row2.locator("input[type=checkbox]").isChecked()), "saved values shown again, still ticked");
  ok(/\d{2}:\d{2}:\d{2}/.test(await l2row2.locator("td").nth(-2).innerText()), "Updated on fills in");

  await page.goto(`${BASE}/vendor/checklist`);
  ok((await page.locator('input[name^="p."][type=radio]').count()) === 10, "15-point checklist: 5 Yes/No points (10 radios)");
  // Partial checklist: lift the browser's required check to prove the server refuses it.
  await page.evaluate(() => document.querySelectorAll("[required]").forEach((e) => e.removeAttribute("required")));
  await page.locator('input[type=radio][value="false"]').first().check();
  m = await submit(page, "Submit checklist");
  ok(/Answer all 15 points/.test(m), `partial checklist refused: "${m}"`);
  await page.reload();
  for (const r of await page.locator('input[type=radio][value="false"]').all()) await r.check();
  await page.locator('input[type=radio][value="true"]').first().check();           // P08 breakdown = Yes -> red
  for (const i of await page.locator('input[name^="p."][inputmode=decimal]').all()) await i.fill("50");
  for (const i of await page.locator('input[name^="plan."]').all()) await i.fill("4");
  for (const i of await page.locator('input[name^="p."][inputmode=numeric]').all()) await i.fill("3");  // actual 3 < plan 4 -> red
  ok((await page.getByText("below norm").count()) === 3, "live red indicator on Yes and on actual below plan (3 points)");
  m = await submit(page, "Submit checklist");
  ok(/Checklist submitted \(version \d+/.test(m), `checklist: "${m}"`);
  await page.goto(`${BASE}/vendor/history?module=CHECKLIST`);
  await page.locator("tbody tr a").first().click();
  await page.getByText("Revision").waitFor();
  const body = await page.locator("body").innerText();
  ok(/P01/.test(body) && /P15/.test(body) && /3 of 4/.test(body), "checklist detail shows typed answers (plan vs actual)");

  await page.goto(`${BASE}/vendor/alerts`);
  ok((await page.locator("h1").innerText()) === "Alerts & Notifications", "alerts page renders");
  ok((await page.locator("[data-tabs] a").allInnerTexts()).join("|") === "Alerts & Notifications|Submission History", "alerts and submission history are one menu item with two tabs");
  await page.locator("[data-tabs] a", { hasText: "Submission History" }).click();
  await page.waitForURL(/\/vendor\/history/);
  ok(/Alerts & Submission History/.test(await page.locator('aside a[class*="bg-white/15"]').innerText()), "the combined menu item stays highlighted on Submission History");
  const menu = (await page.locator("aside nav a").allInnerTexts()).map((t) => t.trim());
  ok(menu.join("|") === "Dashboard|Production Plan|FG Stock Details|FG Stock Coverage Report|L2 Sub-Part Stock Availability|KD Part Stock Availability (Weekly)|Daily Material Requirement Plan|Daily Checklist|Alerts & Submission History|My Profile", `vendor menu in the final order: ${menu.join(" > ")}`);
  await ctx.close();
}

// --- FG Stock Coverage Report: vendor entry sheet, no colour bands (V001, then an import vendor).
{
  const { ctx, page } = await session("V001");
  await page.goto(`${BASE}/vendor/fg-coverage-report`);
  const body = await page.locator("body").innerText();
  ok(!/Coverage summary|Coverage and risk by part|CRITICAL HOURS|STOCK-OUT/i.test(body), "no coverage summary or colour bands for vendors");
  const head = (await page.locator("thead").innerText()).replace(/\s+/g, " ").toUpperCase();
  const cols = ["S.NO", "MATERIAL NO", "BUYER DEPARTMENT", "VICINITY", "REGION", "VILLAGE", "TOWN", "DISTRICT", "STATE", "CATEGORY", "TOTAL STOCK", "SUB-PART STOCK", "T1 VENDOR STOCK", "3-DAY PLAN", "D+1", "D+2", "D+3", "D+4", "COVERAGE DAYS", "UPDATED ON", "✓"];
  const order = cols.map((c) => head.indexOf(c));
  ok(order.every((i, j) => i >= 0 && (j === 0 || i > order[j - 1])), `report columns in the asked order: ${head}`);
  ok(!/TIMESTAMP/.test(head), "no separate timestamp column");
  const row = page.locator("tbody tr[data-material]").first();
  const rowText = await row.innerText();
  ok(/Chengalpattu/.test(rowText) && /Tamil Nadu/.test(rowText) && /General/.test(rowText), "location from the vendor profile, category General");
  const tick = row.locator("input[type=checkbox]");
  await row.locator('input[name^="total."]').fill("850");
  await row.locator('input[name^="subt1."]').fill("400");
  await row.locator('input[name^="t1v."]').fill("");
  ok(!(await tick.isChecked()), "no tick while a box is empty");
  await row.locator('input[name^="t1v."]').fill("120");
  await row.locator('input[name^="days."]').fill("");
  ok(!(await tick.isChecked()), "no tick while coverage days is empty");
  await row.locator('input[name^="days."]').fill("4.5");
  ok(/whole days only/.test(await row.innerText()), "coverage days must be whole days");
  await row.locator('input[name^="days."]').fill("7");
  ok(/covered for 7 days/.test(await row.innerText()) && (await tick.isChecked()), "covered for 7 days, row ticks itself");
  if (await page.locator("#delayReason").isVisible()) await page.fill("#delayReason", "Stock count took longer today");
  const m = await submit(page, "Submit coverage report");
  ok(/FG stock coverage report submitted/.test(m), `report saved: "${m}"`);
  await page.reload();
  const row2 = page.locator("tbody tr[data-material]").first();
  const cells = row2.locator("td");
  const n = await cells.count();
  const upd = await cells.nth(n - 2).innerText();
  ok(/\d{2} \w{3} \d{4}/.test(upd) && /\d{2}:\d{2}:\d{2}/.test(upd), `Updated on fills in: "${upd.replace(/\n/g, " ")}"`);
  ok((await row2.locator('input[name^="t1v."]').inputValue()) === "120" && (await row2.locator('input[name^="days."]').inputValue()) === "7" && (await row2.locator("input[type=checkbox]").isChecked()), "saved values shown again, still ticked");
  await ctx.close();
}

// --- Checklist page: only the 15 points; remarks only after 10:00 when not yet sent (LATE_CHECKLIST_VENDOR).
{
  const { ctx, page } = await session("V001");
  await page.goto(`${BASE}/vendor/checklist`);
  const body = await page.locator("body").innerText();
  ok(!/My last 14 days|Timing|due by 10:00/i.test(body), "no timing text or 14-day history for vendors");
  ok(!(await page.locator("#delayReason").count()), "no remark box once today's checklist is sent");
  ok(!(await page.locator("[data-countdown]").count()), "no countdown once today's checklist is sent");
  await ctx.close();
}
if (process.env.LATE_CHECKLIST_VENDOR) {
  const { ctx, page } = await session(process.env.LATE_CHECKLIST_VENDOR);
  await page.goto(`${BASE}/vendor/checklist`);
  const box = await page.locator("#delayReason").waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
  const heads = await page.locator("thead").allInnerTexts();
  ok(box && !heads.some((h) => /REMARKS/i.test(h)), "after 10:00 with nothing sent, one remark box appears (no per-point column)");
  for (const r of await page.locator('input[type=radio][value="false"]').all()) await r.check();
  for (const i of await page.locator('input[name^="p."][inputmode=decimal]').all()) await i.fill("50");
  for (const i of await page.locator('input[name^="plan."]').all()) await i.fill("4");
  for (const i of await page.locator('input[name^="p."][inputmode=numeric]').all()) await i.fill("4");
  let m = await submit(page, "Submit checklist");
  ok(/Enter a remark/.test(m), `refused without the remark: "${m}"`);
  await page.fill("#delayReason", "Shift started late");
  m = await submit(page, "Submit checklist");
  ok(/Checklist submitted \(version 1, recorded as late\)/.test(m), `late checklist with one remark accepted: "${m}"`);
  await ctx.close();
}

// --- Excel-style entry grids and the Daily Material Requirement Plan.
{
  const { ctx, page } = await session("V001");
  await page.goto(`${BASE}/vendor/material-requirement`);
  const head = (await page.locator("thead").innerText()).replace(/\s+/g, " ").toUpperCase();
  ok(["S.NO", "PLANT", "SHOP", "MATERIAL NO", "MATERIAL DESCRIPTION", "CLOSING STOCK (YESTERDAY)", "WIP QTY", "D+14", "3-DAY PLAN", "UPDATED ON"].every((c) => head.includes(c)), `requirement plan columns: ${head}`);
  ok((await page.locator("thead th").filter({ hasText: /^D(\+\d+)?/ }).count()) === 15, "required qty for D to D+14 (15 days)");
  const rows = page.locator("tbody tr[data-material]");
  const r1 = rows.nth(0), r2 = rows.nth(1);
  // Keyboard: Enter goes down, Arrow Right goes to the next cell, Arrow Up goes back up.
  await r1.locator('input[name^="closing."]').click();
  await page.keyboard.type("100");
  await page.keyboard.press("Enter");
  ok(await r2.locator('input[name^="closing."]').evaluate((e) => e === document.activeElement), "Enter moves to the cell below");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  ok(await r1.locator('input[name^="wip."]').evaluate((e) => e === document.activeElement), "arrow keys move between cells");
  await page.keyboard.type("50");
  // Paste a block copied from Excel: D, D+1, D+2 for two rows.
  await r1.locator('input[name^="d0."]').focus();
  await page.evaluate(() => {
    const dt = new DataTransfer(); dt.setData("text/plain", "10\t20\t30\r\n1\t2\t3\r\n");
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  const got = [await r1.locator('input[name^="d0."]').inputValue(), await r1.locator('input[name^="d2."]').inputValue(), await r2.locator('input[name^="d1."]').inputValue()];
  ok(got.join(",") === "10,30,2", `paste from Excel fills the block (${got})`);
  ok((await r1.locator("[data-three]").innerText()) === "210", `3-day plan = closing + WIP + D + D+1 + D+2 = ${await r1.locator("[data-three]").innerText()}`);
  ok(await r1.locator("input[type=checkbox]").isChecked(), "row ticks when closing, WIP and D to D+2 are filled");
  const mat = await r1.getAttribute("data-material");
  const m = await submit(page, "Submit requirement plan");
  ok(/requirement plan submitted/i.test(m), `requirement plan saved: "${m}"`);
  await page.reload();
  const r1b = page.locator("tbody tr[data-material]").nth(0);
  ok((await r1b.locator('input[name^="closing."]').inputValue()) === "100" && /\d{2}:\d{2}:\d{2}/.test(await r1b.locator("td").nth(-2).innerText()), "saved values and Updated On shown again");

  await page.goto(`${BASE}/vendor/fg-stock`);
  const fgRow = page.locator(`tbody tr[data-material="${mat}"]`).first();
  ok((await fgRow.locator("[data-three]").innerText()).replace(/,/g, "") === "210", "FG Stock Details 3-day plan comes from the requirement plan");
  await page.waitForLoadState("networkidle");
  const hmi = page.locator('tbody tr[data-material] input[name^="hmi."]');
  await hmi.nth(0).focus();
  await page.keyboard.press("ArrowDown");
  ok(await hmi.nth(1).evaluate((e) => e === document.activeElement), "FG Stock Details: Arrow Down moves to the cell below");
  ok((await page.locator(".xl-grid").count()) === 1, "FG Stock Details uses the Excel-style grid");
  await page.goto(`${BASE}/vendor/checklist`);
  ok((await page.locator(".xl-grid").count()) === 0, "daily checklist left as it is");
  await ctx.close();
}

// --- Vendor dashboard: parts with LP/KD, pending updates today, unread notifications, alerts after 10:00,
//     plan revision notice only when the MRP has an open stock-shortage follow-up (SHORTAGE_VENDOR).
for (const [id, lpN, kdN] of [["V001", 12, 3], ["V026", 4, 20]]) {
  const { ctx, page } = await session(id);
  await page.goto(`${BASE}/vendor`);
  const main = await page.locator("main").innerText();
  ok(/Vendor Dashboard/.test(main) && !/Assigned MRP/i.test(main), `${id}: professional title, no Assigned MRP card`);
  ok((await page.locator('[data-pie="Supplied parts"] [data-slice="LP parts"]').innerText()).includes(String(lpN)) && new RegExp(`Supplied Parts \\(LP ${lpN} / KD ${kdN}\\)`).test(main), `${id}: parts count LP ${lpN} / KD ${kdN}`);
  const types = await page.locator("table tbody tr td:last-child").allInnerTexts();
  ok(types.length === lpN + kdN && types.filter((t) => t === "LP").length === lpN && types.filter((t) => t === "KD").length === kdN, `${id}: each part marked LP or KD (a mix of both)`);
  ok(/Updates Due – Today/.test(main) && /Unread Notifications/.test(main), `${id}: pending updates and unread notifications shown`);
  const work = await page.locator("[data-work]").evaluateAll((e) => e.map((x) => x.getAttribute("data-work")));
  ok(work.includes("CHECKLIST") && work.includes("FG_STOCK"), `${id}: work list fits the parts, every day (${work.join(", ")})`);
  const overdue = await page.locator("[data-work] >> text=Overdue").count();
  const after10 = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(new Date())) >= 10;
  ok((await page.locator("[data-alerts]").count()) === (after10 && overdue > 0 ? 1 : 0), `${id}: alerts only after 10:00 when something is pending (${overdue} overdue)`);
  if (id !== process.env.SHORTAGE_VENDOR) ok(!/Production Plan Revision/.test(main), `${id}: no plan revision notice without an MRP shortage`);
  await ctx.close();
}
if (process.env.SHORTAGE_VENDOR) {
  const { ctx, page } = await session(process.env.SHORTAGE_VENDOR);
  await page.goto(`${BASE}/vendor`);
  ok(/Production Plan Revision – Stock Shortage/.test(await page.locator("main").innerText()), "plan revision notice shows when the MRP flags a shortage");
  await ctx.close();
}

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
