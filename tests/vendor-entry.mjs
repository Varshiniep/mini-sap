// Phase 4 data-entry test. WRITES to the database (new submission versions;
// nothing existing is changed). Run against a disposable mock database.
//   BASE_URL=http://localhost:3000 node tests/vendor-entry.mjs
// Env: LATE_VENDOR (vendor for the FG stock checks, default V023), KD_VENDOR (no KD update yet today),
//      FOREIGN_ALLOC (an allocation id belonging to a different vendor).
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD ?? "Demo@1234";
const LATE_VENDOR = process.env.LATE_VENDOR ?? "V023";
const KD_VENDOR = process.env.KD_VENDOR ?? "V029";   // has KD materials, no KD update today
const FOREIGN_ALLOC = process.env.FOREIGN_ALLOC;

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

// --- Late first update needs a delay reason (KD stock: nobody has sent it today in the mock data).
{
  const { ctx, page } = await session(KD_VENDOR);
  await page.goto(`${BASE}/vendor/kd-stock`);
  await page.locator('input[name^="avail."]').first().fill("900");
  await page.locator('input[name^="days."]').first().fill("30");
  if (!(await page.locator("#delayReason").isVisible())) {
    console.log(`SKIP  ${KD_VENDOR} already sent KD stock today, so the late-first-update checks cannot run; set KD_VENDOR to another imported vendor`);
  } else {
  let m = await submit(page, "Submit KD stock");
  ok(/delay reason/i.test(m), `late KD stock without reason is refused: "${m}"`);
  await page.fill("#delayReason", "Customs clearance delayed the count");
  m = await submit(page, "Submit KD stock");
  ok(/version 1/.test(m) && /late/.test(m), `late KD stock with reason accepted as v1, recorded late (scenario 13): "${m}"`);
  await page.reload();
  ok(/Critical|Red/i.test(await page.locator("tbody").first().innerText()), "30 coverage days banded red (< 35)");
  }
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
  await page.goto(`${BASE}/vendor/history?module=FG_STOCK&date=2026-12-12`);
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
  await page.goto(`${BASE}/vendor/history?module=FG_COVERAGE&date=2026-12-12`);
  ok((await page.locator("tbody tr").count()) >= 1, "coverage version shows in history");

  await page.goto(`${BASE}/vendor/l2-stock`);
  await page.locator('input[name^="req."]').first().fill("500");
  await page.locator('input[name^="avail."]').first().fill("300");
  m = await submit(page, "Submit L2 availability");
  ok(/L2 availability submitted/.test(m), `L2: "${m}"`);
  await page.reload();
  ok(/short 200/.test(await page.locator("tbody").first().innerText()), "L2 shortfall shown (500 required, 300 available)");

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
  await ctx.close();
}

// --- FG Stock Coverage Report: vendor entry sheet, no colour bands (V001, then an import vendor).
{
  const { ctx, page } = await session("V001");
  await page.goto(`${BASE}/vendor/fg-coverage-report`);
  const body = await page.locator("body").innerText();
  ok(!/Coverage summary|Coverage and risk by part|CRITICAL HOURS|STOCK-OUT/i.test(body), "no coverage summary or colour bands for vendors");
  const head = (await page.locator("thead").innerText()).replace(/\s+/g, " ").toUpperCase();
  const cols = ["S.NO", "MATERIAL NO", "BUYER DEPARTMENT", "VICINITY", "REGION", "VILLAGE", "TOWN", "DISTRICT", "STATE", "CATEGORY", "TOTAL STOCK", "SUB-PART STOCK", "T1 VENDOR STOCK", "COVERAGE DAYS", "UPDATED ON", "✓"];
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

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
