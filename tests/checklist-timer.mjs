// Checklist timer test. WRITES to the database. Run against a disposable mock database,
// after 10:31 IST, with a vendor that has NOT sent today's checklist (TIMER_VENDOR) and is
// assigned to TIMER_MRP. Needs CRON_SECRET in the environment (same as the server).
//   BASE_URL=http://localhost:3000 TIMER_VENDOR=V099 node tests/checklist-timer.mjs
import "dotenv/config";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD ?? "Demo@1234";
const VENDOR = process.env.TIMER_VENDOR ?? "V099";
const MRP = process.env.TIMER_MRP ?? "MRP001";

let failures = 0;
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) failures++; };

const job = async (auth = true) => {
  const res = await fetch(`${BASE}/api/jobs/checklist`, { method: "POST", headers: auth ? { authorization: `Bearer ${process.env.CRON_SECRET}` } : {} });
  return { status: res.status, body: await res.json() };
};

ok((await job(false)).status === 401, "timer endpoint refuses a call without the secret");
const run1 = await job();
ok(run1.status === 200 && run1.body.evaluated > 0, `timer run: ${JSON.stringify(run1.body)}`);
const run2 = await job();
ok(run2.status === 200 && run2.body.sent === 0, "second run sends nothing new (idempotent)");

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

{
  const { ctx, page } = await session(MRP);
  await page.goto(`${BASE}/mrp/alerts?open=1`);
  await page.getByText(`${VENDOR} · reporting date`).first().waitFor({ timeout: 15000 }).catch(() => {});
  ok((await page.locator("li", { hasText: `${VENDOR} · reporting date` }).filter({ has: page.getByText("Checklist not submitted", { exact: true }) }).count()) >= 2, `${MRP} sees red 10:01 and 10:31 alerts for ${VENDOR}`);
  await ctx.close();
}
{
  const { ctx, page } = await session(VENDOR);
  await page.goto(`${BASE}/vendor/checklist`);
  await page.getByText("Stage 2 e-mail").waitFor({ timeout: 15000 }).catch(() => {});
  ok(/delay remark is required/.test(await page.locator("body").innerText()), "vendor is told a delay remark is required");
  ok(/IMMEDIATE ACTION REQUIRED/.test(await page.locator("body").innerText()), "vendor sees the 10:31 e-mail on the checklist page");
  for (const r of await page.locator('input[type=radio][value="false"]').all()) await r.check();
  for (const i of await page.locator('input[name^="p."][inputmode=decimal]').all()) await i.fill("50");
  for (const i of await page.locator('input[name^="plan."]').all()) await i.fill("2");
  for (const i of await page.locator('input[name^="p."][inputmode=numeric]').all()) await i.fill("2");
  await page.fill("#delayReason", "Timer test: supervisor on leave");
  await page.getByRole("button", { name: "Submit checklist" }).click();
  await page.locator("form [role=status], form [role=alert]").first().waitFor({ timeout: 15000 });
  const m = await page.locator("form [role=status], form [role=alert]").first().innerText();
  ok(/Checklist submitted .*recorded as late/.test(m), `late checklist with remark accepted: "${m}"`);
  await ctx.close();
}
{
  const { ctx, page } = await session(MRP);
  await page.goto(`${BASE}/mrp/alerts`);
  await page.getByText(`${VENDOR} · reporting date`).first().waitFor({ timeout: 15000 }).catch(() => {});
  const items = page.locator("li", { hasText: `${VENDOR} · reporting date` });
  ok((await items.filter({ hasText: "Vendor submitted at" }).count()) >= 2 && (await items.filter({ has: page.getByText("Checklist not submitted", { exact: true }) }).count()) === 0, `${MRP}'s alerts for ${VENDOR} turned green ("Vendor submitted")`);
  await page.goto(`${BASE}/mrp/checklist?vendor=${VENDOR}`);
  await page.getByText("Timer test: supervisor on leave").first().waitFor({ timeout: 15000 }).catch(() => {});
  const t = await page.locator("body").innerText();
  ok(/After 10:31/.test(t) && /Timer test: supervisor on leave/.test(t), "14-day history shows the late day and the remark");
  await ctx.close();
}
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
