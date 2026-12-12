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
  ok(/Critical/.test(await page.locator("tbody").first().innerText()), "30 coverage days banded Critical (< 35)");
  }
  await ctx.close();
}

// --- FG stock: every update is a new version.
{
  const { ctx, page } = await session(LATE_VENDOR);
  await page.goto(`${BASE}/vendor/fg-stock?tab=stock`);
  await page.locator('input[name^="hmi."]').first().fill("120");
  await page.locator('input[name^="transit."]').first().fill("50");
  let m = await submit(page, "Submit FG stock");
  const v1 = Number(/version (\d+)/.exec(m)?.[1]);
  ok(v1 >= 1 && !/late/.test(m), `FG stock accepted: "${m}"`);
  await page.reload();
  await page.locator('input[name^="hmi."]').first().fill("130");
  m = await submit(page, "Submit FG stock");
  ok(new RegExp(`version ${v1 + 1}`).test(m), `second update kept as v${v1 + 1} (scenario 20): "${m}"`);
  await page.goto(`${BASE}/vendor/history?module=FG_STOCK&date=2026-12-12`);
  ok((await page.locator("tbody tr").count()) >= 2, "history shows both versions");
  await page.locator("tbody tr a").first().click();
  await page.getByText("Revision").waitFor();
  ok((await page.locator("body").innerText()).includes(`previous v${v1}`), "latest detail links to the previous version");

  // Scenario 16: a material allocated to another vendor is rejected.
  if (FOREIGN_ALLOC) {
    await page.goto(`${BASE}/vendor/fg-stock?tab=stock`);
    await page.evaluate((id) => {
      const i = document.createElement("input"); i.type = "hidden"; i.name = `hmi.${id}`; i.value = "10";
      document.querySelector('input[name^="hmi."]').form.appendChild(i);
    }, FOREIGN_ALLOC);
    await page.locator('input[name^="hmi."]:not([type=hidden])').first().fill("1");
    m = await submit(page, "Submit FG stock");
    ok(/not allocated/.test(m), `foreign allocation rejected (scenario 16): "${m}"`);
  }
  await ctx.close();
}

// --- Coverage, rolling plan, L2, checklist as V001.
{
  const { ctx, page } = await session("V001");
  await page.goto(`${BASE}/vendor/fg-stock?tab=coverage`);
  await page.locator('input[name^="d2."]').first().fill("200");
  await page.locator('input[name^="d3."]').first().fill("150");
  await page.locator('input[name^="days."]').first().fill("2.5");
  let m = await submit(page, "Submit FG coverage");
  ok(/FG coverage submitted/.test(m), `coverage: "${m}"`);

  await page.goto(`${BASE}/vendor/fg-stock?tab=rolling`);
  await page.fill('input[name="planned.T01"]', "40");
  await page.fill('input[name="actual.T01"]', "40");
  await page.selectOption('select[name="status.T01"]', "SUPPLIED");
  await page.fill('input[name="planned.T07"]', "45");
  await page.selectOption('select[name="status.T07"]', "DELAYED");
  m = await submit(page, "Submit rolling plan");
  ok(/Rolling plan for .* submitted: 2 row/.test(m), `rolling plan T01 + T07 (next day): "${m}"`);
  await page.reload();
  ok(/delayed/.test(await page.locator("tbody").first().innerText()), "current position shows the delayed slot");

  await page.goto(`${BASE}/vendor/l2-stock`);
  await page.locator('input[name^="req."]').first().fill("500");
  await page.locator('input[name^="avail."]').first().fill("300");
  m = await submit(page, "Submit L2 availability");
  ok(/L2 availability submitted/.test(m), `L2: "${m}"`);
  await page.reload();
  ok(/short 200/.test(await page.locator("tbody").first().innerText()), "L2 shortfall shown (500 required, 300 available)");

  await page.goto(`${BASE}/vendor/checklist`);
  for (const r of await page.locator('input[type=radio][value="true"]').all()) await r.check();
  for (const t of await page.locator('input[name^="p."][maxlength="1000"]').all()) await t.fill("ok");
  for (const i of await page.locator('input[name^="p."][inputmode=decimal]').all()) await i.fill("12");
  await page.locator('input[type=date]').first().fill("2026-12-12");
  await page.locator("select").first().selectOption("OK");
  m = await submit(page, "Submit checklist");
  ok(/Checklist submitted \(version \d+/.test(m), `checklist: "${m}"`);
  await page.goto(`${BASE}/vendor/history?module=CHECKLIST`);
  await page.locator("tbody tr a").first().click();
  await page.getByText("Revision").waitFor();
  const body = await page.locator("body").innerText();
  ok(/C01/.test(body) && /C15/.test(body) && /Yes/.test(body), "checklist detail shows typed answers");

  await page.goto(`${BASE}/vendor/alerts`);
  ok((await page.locator("h1").innerText()) === "Alerts & Notifications", "alerts page renders");
  await ctx.close();
}

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
