// Admin portal test: user management, MRP management and settings.
// WRITES to the database: it creates a test user and a test MRP (both left
// deactivated at the end) and changes one setting and changes it back.
// Run against the mock database only, with the app running:
//   BASE_URL=http://localhost:3000 node tests/admin.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD ?? "Demo@1234";
const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const TEST_USER = `T${RUN}`;
const TEMP = `Temp${RUN}9x`;
const OWN = `Own${RUN}7y`;

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`); if (!cond) failures++; };

const browser = await chromium.launch({ channel: "chrome" });

async function login(page, id, pw) {
  await page.goto(`${BASE}/login`);
  await page.fill("#loginId", id);
  await page.fill("#password", pw);
  await page.click("form button");
  await Promise.race([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 }),
    page.locator("p.bg-red-50, .text-red-700").first().waitFor({ timeout: 15000 }),
  ]).catch(() => {});
}
async function pickMrp(select, code) {
  const value = await select.locator("option").evaluateAll((os, c) => os.find((o) => o.textContent.startsWith(c))?.value, code);
  await select.selectOption(value);
}
const flash = async (page) => {
  await page.locator("[data-flash]").first().waitFor({ timeout: 15000 }).catch(() => {});
  const el = page.locator("[data-flash]").first();
  return (await el.count()) ? { kind: await el.getAttribute("data-flash"), text: await el.innerText() } : { kind: null, text: "" };
};
async function submit(page, button) {
  // Wait for the server action's POST, then for the page to show a new message.
  const prevUrl = page.url();
  const prevText = await page.locator("[data-flash]").first().innerText().catch(() => "");
  const posted = page.waitForResponse((r) => r.request().method() === "POST", { timeout: 20000 }).catch(() => {});
  await button.click();
  await posted;
  for (let i = 0; i < 40; i++) {
    const t = await page.locator("[data-flash]").first().innerText().catch(() => "");
    if (t && (t !== prevText || page.url() !== prevUrl)) break;
    await page.waitForTimeout(250);
  }
  return flash(page);
}

const ctx = await browser.newContext();
const admin = await ctx.newPage();
const errors = [];
admin.on("pageerror", (e) => errors.push(e.message));
await login(admin, "ADMIN01", PASSWORD);
ok(new URL(admin.url()).pathname === "/admin", "ADMIN01 signs in");

// ---- users
await admin.goto(`${BASE}/admin/users`);
await admin.locator("summary", { hasText: "Create user" }).click();
const form = admin.locator("form", { has: admin.locator("input[name=login_id]") });
await form.locator("input[name=login_id]").fill(TEST_USER);
await form.locator("input[name=full_name]").fill("Test Chief User");
await form.locator("select[name=role]").selectOption("CHIEF_MRP");
await form.locator("input[name=password]").fill("short");
let f = await submit(admin, form.locator("button", { hasText: "Create user" }));
ok(f.kind === "err" && /at least/.test(f.text), `weak password is refused (${f.text})`);

await admin.goto(`${BASE}/admin/users`);
await admin.locator("summary", { hasText: "Create user" }).click();
await form.locator("input[name=login_id]").fill(TEST_USER);
await form.locator("input[name=full_name]").fill("Test Chief User");
await form.locator("select[name=role]").selectOption("CHIEF_MRP");
await form.locator("input[name=password]").fill(TEMP);
f = await submit(admin, form.locator("button", { hasText: "Create user" }));
ok(f.kind === "ok" && new URL(admin.url()).pathname === `/admin/users/${TEST_USER}`, `creates user ${TEST_USER} (${f.text})`);

await admin.goto(`${BASE}/admin/users`);
await admin.locator("summary", { hasText: "Create user" }).click();
await form.locator("input[name=login_id]").fill(TEST_USER);
await form.locator("input[name=full_name]").fill("Duplicate");
await form.locator("select[name=role]").selectOption("ADMIN");
await form.locator("input[name=password]").fill(TEMP);
f = await submit(admin, form.locator("button", { hasText: "Create user" }));
ok(f.kind === "err" && f.text.includes("already exists"), "duplicate user ID is refused");

// New user must change the temporary password.
{
  const c = await browser.newContext(); const p = await c.newPage();
  await login(p, TEST_USER, TEMP);
  ok(new URL(p.url()).pathname === "/chief/profile", "a temporary password sends the user to My Profile");
  ok(await p.locator("[data-change-password]", { hasText: "temporary password" }).count() === 1, "My Profile asks for a new password");
  await p.fill("input[name=current]", TEMP);
  await p.fill("input[name=next]", OWN);
  await p.fill("input[name=confirm]", OWN);
  await p.click("[data-change-password] button");
  await p.locator("[data-change-password] [role=status]").waitFor({ timeout: 15000 }).catch(() => {});
  ok((await p.locator("[data-change-password]").innerText()).includes("Password changed"), "user changes their password");
  await c.close();
  const c2 = await browser.newContext(); const p2 = await c2.newPage();
  await login(p2, TEST_USER, OWN);
  ok(new URL(p2.url()).pathname === "/chief", "the new password signs in to the Chief portal");
  await c2.close();
}

const userPage = `${BASE}/admin/users/${TEST_USER}`;
const statusBtn = (label) => admin.locator("form", { has: admin.locator("input[name=reason]") }).locator("button", { hasText: label });
await admin.goto(userPage);
await admin.locator("form input[name=reason]").first().fill("Test lock");
f = await submit(admin, statusBtn("Lock"));
ok(f.kind === "ok" && f.text.includes("locked"), "admin locks the account");
{
  const c = await browser.newContext(); const p = await c.newPage();
  await login(p, TEST_USER, OWN);
  ok((await p.locator("body").innerText()).includes("locked"), "a locked account cannot sign in");
  await c.close();
}
f = await submit(admin, statusBtn("Unlock"));
ok(f.kind === "ok" && f.text.includes("active"), "admin unlocks the account");
f = await submit(admin, statusBtn("Deactivate"));
ok(f.kind === "ok" && f.text.includes("inactive"), "admin deactivates the account");
f = await submit(admin, statusBtn("Activate"));
ok(f.kind === "ok" && f.text.includes("active"), "admin activates the account");

await admin.locator("form", { hasText: "Temporary password" }).locator("input[name=password]").fill(TEMP);
f = await submit(admin, admin.locator("button", { hasText: "Set temporary password" }));
ok(f.kind === "ok", "admin resets the password");
ok((await admin.locator("body").innerText()).includes("Change due at next sign-in"), "reset marks the password change as due");

const roleForm = admin.locator("form", { has: admin.locator("select[name=role]") });
await roleForm.locator("select[name=role]").selectOption("VENDOR");
await roleForm.locator("select[name=vendor_code]").selectOption("");
f = await submit(admin, roleForm.locator("button", { hasText: "Change role" }));
ok(f.kind === "err" && f.text.includes("vendor"), "vendor role needs a vendor");
await roleForm.locator("select[name=role]").selectOption("VENDOR");
await roleForm.locator("select[name=vendor_code]").selectOption("V001");
f = await submit(admin, roleForm.locator("button", { hasText: "Change role" }));
ok(f.kind === "ok" && f.text.includes("VENDOR"), "admin changes the role to Vendor");
{
  const c = await browser.newContext(); const p = await c.newPage();
  await login(p, TEST_USER, TEMP);
  ok(new URL(p.url()).pathname === "/vendor/profile", "the user now opens the Vendor portal");
  await c.close();
}
await admin.goto(`${BASE}/admin/users/ADMIN01`);
ok(await admin.locator("button", { hasText: "Deactivate" }).count() === 0, "admin cannot deactivate their own account");

// ---- MRPs
await admin.goto(`${BASE}/admin/mrps`);
const before = await admin.locator("table tbody tr").count();
await admin.locator("summary", { hasText: "Create MRP" }).click();
const mf = admin.locator("form", { has: admin.locator("input[name=department]") });
await mf.locator("input[name=full_name]").fill(`Test MRP ${RUN}`);
await mf.locator("input[name=email]").fill(`test.${RUN.toLowerCase()}@minisap.example.com`);
await mf.locator("input[name=password]").fill(TEMP);
f = await submit(admin, mf.locator("button", { hasText: "Create MRP" }));
const newCode = new URL(admin.url()).pathname.split("/").pop();
ok(f.kind === "ok" && /^MRP\d{3}$/.test(newCode), `creates ${newCode} with its sign-in`);
await admin.goto(`${BASE}/admin/mrps`);
ok(await admin.locator("table tbody tr").count() === before + 1, "MRP list shows the new MRP");

await admin.goto(`${BASE}/admin/mrps/MRP001`);
const moveForm = admin.locator("form", { hasText: "Move ticked vendors to" });
const boxes = moveForm.locator("input[name=vendor_id]");
const ownCount = await boxes.count();
const picked = [await boxes.nth(ownCount - 1).getAttribute("value"), await boxes.nth(ownCount - 2).getAttribute("value")];
await boxes.nth(ownCount - 1).check();
await boxes.nth(ownCount - 2).check();
await pickMrp(moveForm.locator("select[name=to_mrp_id]"), newCode);
await moveForm.locator("input[name=reason]").fill("Test move");
f = await submit(admin, moveForm.locator("button", { hasText: "Move ticked vendors" }));
ok(f.kind === "ok" && f.text.startsWith("2 vendors moved"), `moves 2 vendors from MRP001 to ${newCode}`);
ok(await admin.locator("form", { hasText: "Move ticked vendors to" }).locator("input[name=vendor_id]").count() === ownCount - 2, "MRP001 now has 2 fewer vendors");

await admin.goto(`${BASE}/admin/mrps/${newCode}`);
ok(await admin.locator("form", { hasText: "Move ticked vendors to" }).locator("input[name=vendor_id]").count() === 2, `${newCode} has the 2 vendors`);
f = await submit(admin, admin.locator("button", { hasText: "Deactivate MRP" }));
ok(f.kind === "err" && f.text.includes("Hand over"), "an MRP with vendors cannot be deactivated");
const ho = admin.locator("form", { hasText: "Hand over all vendors to" });
await pickMrp(ho.locator("select[name=to_mrp_id]"), "MRP001");
await ho.locator("input[name=reason]").fill("Test handover back");
f = await submit(admin, ho.locator("button"));
ok(f.kind === "ok" && f.text.includes("MRP001"), "hands over all vendors back to MRP001");
ok((await admin.locator("body").innerText()).includes("completed to MRP001"), "handover status is shown");
f = await submit(admin, admin.locator("button", { hasText: "Deactivate MRP" }));
ok(f.kind === "ok" && f.text.includes("deactivated"), "the empty MRP is deactivated");
{
  const c = await browser.newContext(); const p = await c.newPage();
  await login(p, newCode, TEMP);
  ok((await p.locator("body").innerText()).includes("inactive"), "a deactivated MRP cannot sign in");
  await c.close();
}
await admin.goto(`${BASE}/admin/mrps/MRP001`);
const back = await admin.locator("form", { hasText: "Move ticked vendors to" }).locator("input[name=vendor_id]").evaluateAll((els) => els.map((e) => e.value));
ok(back.length === ownCount && picked.every((v) => back.includes(v)), "MRP001 has all its vendors again");

// ---- settings
await admin.goto(`${BASE}/admin/settings`);
const row = admin.locator("tr[data-setting='checklist.history_window_days']");
const old = await row.locator("input[name=value]").inputValue();
await row.locator("input[name=value]").fill("abc");
await row.locator("input[name=reason]").fill("Test");
f = await submit(admin, row.locator("button"));
ok(f.kind === "err" && f.text.includes("number"), "a setting refuses a wrong type");
await row.locator("input[name=value]").fill(String(Number(old) + 1));
await row.locator("input[name=reason]").fill("Test change");
f = await submit(admin, row.locator("button"));
ok(f.kind === "ok", "admin changes a setting");
await row.locator("input[name=value]").fill(old);
await row.locator("input[name=reason]").fill("Test restore");
f = await submit(admin, row.locator("button"));
ok(f.kind === "ok" && await row.locator("input[name=value]").inputValue() === old, "admin changes it back");
ok(await admin.locator("table", { hasText: "Test restore" }).count() === 1, "change history lists the change");
ok(await admin.locator("tr[data-setting='schema.version'] input").count() === 0, "schema version is not editable");

// ---- clean up: leave the test user deactivated
await admin.goto(userPage);
await submit(admin, statusBtn("Deactivate"));
await admin.goto(`${BASE}/admin/audit`);
ok(errors.length === 0, `no browser errors ${errors.join(" | ")}`);
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll admin checks passed");
process.exit(failures ? 1 : 0);
