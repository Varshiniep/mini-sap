"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { getSetting } from "@/lib/settings";
import { businessToday } from "@/lib/scope";

// Admin portal write actions: user accounts, MRP accounts and vendor handover,
// and system settings. Every change is audited. Each action ends with a
// redirect that carries a short ok/err message for the page to show.

type Session = Awaited<ReturnType<typeof requireRole>>;

function back(path: string, kind: "ok" | "err", msg: string): never {
  revalidatePath("/admin", "layout");
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);
}

function audit(s: Session, module: string, action: string, table: string, id: string, before?: unknown, after?: unknown, reason?: string, schema = "security") {
  return writeAudit({ userId: s.userId, role: s.role, portal: "ADMIN", module, action, entitySchema: schema, entityTable: table, entityId: id, before, after, reason });
}

const DAY = 86_400_000;
function todayDate() {
  return new Date(businessToday() + "T00:00:00Z");
}

const opt = (max: number) => z.string().trim().max(max).transform((v) => v || null);
const email = z.string().trim().max(150).refine((v) => !v || z.email().safeParse(v).success, "Enter a valid email address.").transform((v) => v || null);
const phone = z.string().trim().max(30).refine((v) => !v || /^[+0-9 ()-]{6,30}$/.test(v), "Enter a valid phone number.").transform((v) => v || null);
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

async function checkPassword(pw: string): Promise<string | null> {
  const min = Number(await getSetting("password.min_length", 8));
  if (pw.length < min) return `Password must be at least ${min} characters.`;
  if (pw.length > 72) return "Password must be at most 72 characters.";
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return "Password must contain letters and numbers.";
  return null;
}

function firstError(e: z.ZodError) {
  return e.issues[0]?.message ?? "Check the form values.";
}

async function roleId(code: string) {
  const r = await prisma.role.findUnique({ where: { role_code: code } });
  if (!r) throw new Error(`Role ${code} missing`);
  return r.role_id;
}

async function activeRoles(userId: string) {
  const today = todayDate();
  return prisma.user_role.findMany({
    where: { user_id: userId, effective_from: { lte: today }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] },
    include: { role: true },
  });
}

// ---------------------------------------------------------------- users

const ASSIGNABLE = ["VENDOR", "CHIEF_MRP", "ADMIN"] as const;

const createUserSchema = z.object({
  login_id: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{3,30}$/, "User ID: 3 to 30 letters, numbers or _."),
  full_name: z.string().trim().min(2, "Enter the full name.").max(150),
  email, phone,
  role: z.enum(ASSIGNABLE, "Choose a role."),
  vendor_code: z.string().trim().max(20),
});

export async function createUser(fd: FormData) {
  const s = await requireRole("ADMIN");
  const p = createUserSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) back("/admin/users", "err", firstError(p.error));
  const d = p.data;
  const pwErr = await checkPassword(str(fd, "password"));
  if (pwErr) back("/admin/users", "err", pwErr);
  if (await prisma.app_user.findUnique({ where: { login_id: d.login_id } })) back("/admin/users", "err", `User ID ${d.login_id} already exists.`);
  let vendorId: string | null = null;
  if (d.role === "VENDOR") {
    const v = d.vendor_code ? await prisma.vendor.findUnique({ where: { vendor_code: d.vendor_code } }) : null;
    if (!v) back("/admin/users", "err", "Choose the vendor this login belongs to.");
    vendorId = v.vendor_id;
  }
  const hash = await bcrypt.hash(str(fd, "password"), 10);
  const rid = await roleId(d.role);
  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.app_user.create({ data: { login_id: d.login_id, full_name: d.full_name, email: d.email, phone: d.phone, vendor_id: vendorId, password_hash: hash, account_status: "ACTIVE", password_reset_required: true } });
    await tx.user_role.create({ data: { user_id: u.user_id, role_id: rid, effective_from: todayDate(), assigned_by: s.userId } });
    return u;
  });
  await audit(s, "USER_MGMT", "CREATE_USER", "app_user", user.user_id, undefined, { login_id: d.login_id, full_name: d.full_name, email: d.email, phone: d.phone, role: d.role, vendor: d.vendor_code || null });
  back(`/admin/users/${d.login_id}`, "ok", `User ${d.login_id} created. They must change the temporary password after signing in.`);
}

const updateUserSchema = z.object({ user_id: z.guid(), full_name: z.string().trim().min(2, "Enter the full name.").max(150), email, phone });

export async function updateUser(fd: FormData) {
  const s = await requireRole("ADMIN");
  const p = updateUserSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) back("/admin/users", "err", firstError(p.error));
  const u = await prisma.app_user.findUnique({ where: { user_id: p.data.user_id } });
  if (!u) back("/admin/users", "err", "User not found.");
  const path = `/admin/users/${u.login_id}`;
  const data = { full_name: p.data.full_name, email: p.data.email, phone: p.data.phone };
  await prisma.$transaction(async (tx) => {
    await tx.app_user.update({ where: { user_id: u.user_id }, data: { ...data, updated_at: new Date() } });
    // Keep the MRP display name in step with the account name.
    await tx.mrp.updateMany({ where: { user_id: u.user_id }, data: { mrp_name: data.full_name } });
  });
  await audit(s, "USER_MGMT", "UPDATE_USER", "app_user", u.user_id, { full_name: u.full_name, email: u.email, phone: u.phone }, data);
  back(path, "ok", "Details saved.");
}

const statusSchema = z.object({ user_id: z.guid(), op: z.enum(["LOCK", "UNLOCK", "ACTIVATE", "DEACTIVATE"]), reason: opt(300) });

export async function setUserStatus(fd: FormData) {
  const s = await requireRole("ADMIN");
  const p = statusSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) back("/admin/users", "err", firstError(p.error));
  const u = await prisma.app_user.findUnique({ where: { user_id: p.data.user_id } });
  if (!u) back("/admin/users", "err", "User not found.");
  const path = `/admin/users/${u.login_id}`;
  if (u.user_id === s.userId && (p.data.op === "LOCK" || p.data.op === "DEACTIVATE")) back(path, "err", "You cannot lock or deactivate your own account.");
  const next = { LOCK: "LOCKED", UNLOCK: "ACTIVE", ACTIVATE: "ACTIVE", DEACTIVATE: "INACTIVE" }[p.data.op];
  await prisma.app_user.update({ where: { user_id: u.user_id }, data: { account_status: next, failed_login_count: next === "ACTIVE" ? 0 : u.failed_login_count, updated_at: new Date() } });
  await audit(s, "USER_MGMT", `${p.data.op}_USER`, "app_user", u.user_id, { account_status: u.account_status }, { account_status: next }, p.data.reason ?? undefined);
  back(path, "ok", `Account is now ${next.toLowerCase()}.`);
}

export async function resetPassword(fd: FormData) {
  const s = await requireRole("ADMIN");
  const id = z.guid().safeParse(fd.get("user_id"));
  if (!id.success) back("/admin/users", "err", "User not found.");
  const u = await prisma.app_user.findUnique({ where: { user_id: id.data } });
  if (!u) back("/admin/users", "err", "User not found.");
  const path = `/admin/users/${u.login_id}`;
  const pw = str(fd, "password");
  const pwErr = await checkPassword(pw);
  if (pwErr) back(path, "err", pwErr);
  await prisma.app_user.update({
    where: { user_id: u.user_id },
    data: { password_hash: await bcrypt.hash(pw, 10), password_reset_required: true, failed_login_count: 0, account_status: u.account_status === "LOCKED" ? "ACTIVE" : u.account_status, updated_at: new Date() },
  });
  await audit(s, "USER_MGMT", "RESET_PASSWORD", "app_user", u.user_id, { account_status: u.account_status }, { password_reset_required: true });
  back(path, "ok", "Temporary password set. The user must change it after signing in.");
}

const roleSchema = z.object({ user_id: z.guid(), role: z.enum(ASSIGNABLE, "Choose a role."), vendor_code: z.string().trim().max(20) });

export async function changeRole(fd: FormData) {
  const s = await requireRole("ADMIN");
  const p = roleSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) back("/admin/users", "err", firstError(p.error));
  const u = await prisma.app_user.findUnique({ where: { user_id: p.data.user_id } });
  if (!u) back("/admin/users", "err", "User not found.");
  const path = `/admin/users/${u.login_id}`;
  if (u.user_id === s.userId) back(path, "err", "You cannot change your own role.");
  const current = await activeRoles(u.user_id);
  const codes = current.map((r) => r.role.role_code);
  if (codes.includes("MRP")) back(path, "err", "This is an MRP account. Hand over its vendors and deactivate it in MRP Management instead.");
  if (codes.length === 1 && codes[0] === p.data.role) back(path, "ok", "Role unchanged.");
  let vendorId = u.vendor_id;
  if (p.data.role === "VENDOR") {
    const v = p.data.vendor_code ? await prisma.vendor.findUnique({ where: { vendor_code: p.data.vendor_code } }) : null;
    if (!v) back(path, "err", "Choose the vendor this login belongs to.");
    vendorId = v.vendor_id;
  }
  const today = todayDate();
  const yesterday = new Date(today.getTime() - DAY);
  const rid = await roleId(p.data.role);
  await prisma.$transaction(async (tx) => {
    for (const r of current) {
      // A role that started today is withdrawn; an older one ends yesterday so history stays intact.
      if (r.effective_from >= today) await tx.user_role.delete({ where: { user_role_id: r.user_role_id } });
      else await tx.user_role.update({ where: { user_role_id: r.user_role_id }, data: { effective_to: yesterday } });
    }
    await tx.user_role.create({ data: { user_id: u.user_id, role_id: rid, effective_from: today, assigned_by: s.userId } });
    await tx.app_user.update({ where: { user_id: u.user_id }, data: { vendor_id: p.data.role === "VENDOR" ? vendorId : null, updated_at: new Date() } });
  });
  await audit(s, "USER_MGMT", "CHANGE_ROLE", "user_role", u.user_id, { roles: codes }, { roles: [p.data.role], vendor: p.data.role === "VENDOR" ? p.data.vendor_code : null });
  back(path, "ok", `Role changed to ${p.data.role.replace("_", " ")}.`);
}

// ---------------------------------------------------------------- MRPs

const createMrpSchema = z.object({
  full_name: z.string().trim().min(2, "Enter the MRP name.").max(150),
  email, phone,
  department: z.string().trim().min(2, "Enter the department.").max(100),
});

export async function createMrp(fd: FormData) {
  const s = await requireRole("ADMIN");
  const p = createMrpSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) back("/admin/mrps", "err", firstError(p.error));
  const pwErr = await checkPassword(str(fd, "password"));
  if (pwErr) back("/admin/mrps", "err", pwErr);
  const codes = await prisma.mrp.findMany({ select: { mrp_code: true } });
  const max = Math.max(0, ...codes.map((c) => Number(c.mrp_code.replace(/\D/g, "")) || 0));
  let n = max + 1;
  let code = `MRP${String(n).padStart(3, "0")}`;
  while (await prisma.app_user.findUnique({ where: { login_id: code } })) code = `MRP${String(++n).padStart(3, "0")}`;
  const hash = await bcrypt.hash(str(fd, "password"), 10);
  const rid = await roleId("MRP");
  const mrp = await prisma.$transaction(async (tx) => {
    const u = await tx.app_user.create({ data: { login_id: code, full_name: p.data.full_name, email: p.data.email, phone: p.data.phone, password_hash: hash, account_status: "ACTIVE", password_reset_required: true } });
    await tx.user_role.create({ data: { user_id: u.user_id, role_id: rid, effective_from: todayDate(), assigned_by: s.userId } });
    return tx.mrp.create({ data: { mrp_code: code, user_id: u.user_id, mrp_name: p.data.full_name, department: p.data.department } });
  });
  await audit(s, "MRP_MGMT", "CREATE_MRP", "mrp", mrp.mrp_id, undefined, { mrp_code: code, ...p.data }, undefined, "core");
  back(`/admin/mrps/${code}`, "ok", `MRP ${code} created with sign-in ${code}. Assign vendors below.`);
}

const updateMrpSchema = createMrpSchema.extend({ mrp_id: z.guid() });

export async function updateMrp(fd: FormData) {
  const s = await requireRole("ADMIN");
  const p = updateMrpSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) back("/admin/mrps", "err", firstError(p.error));
  const m = await prisma.mrp.findUnique({ where: { mrp_id: p.data.mrp_id }, include: { app_user: true } });
  if (!m) back("/admin/mrps", "err", "MRP not found.");
  await prisma.$transaction([
    prisma.mrp.update({ where: { mrp_id: m.mrp_id }, data: { mrp_name: p.data.full_name, department: p.data.department } }),
    prisma.app_user.update({ where: { user_id: m.user_id }, data: { full_name: p.data.full_name, email: p.data.email, phone: p.data.phone, updated_at: new Date() } }),
  ]);
  await audit(s, "MRP_MGMT", "UPDATE_MRP", "mrp", m.mrp_id,
    { mrp_name: m.mrp_name, department: m.department, email: m.app_user.email, phone: m.app_user.phone },
    { mrp_name: p.data.full_name, department: p.data.department, email: p.data.email, phone: p.data.phone }, undefined, "core");
  back(`/admin/mrps/${m.mrp_code}`, "ok", "Details saved.");
}

async function currentAssignments(vendorIds: string[]) {
  const today = todayDate();
  return prisma.mrp_vendor_assignment.findMany({
    where: { vendor_id: { in: vendorIds }, status: "ACTIVE", OR: [{ effective_to: null }, { effective_to: { gte: today } }] },
  });
}

export async function setMrpActive(fd: FormData) {
  const s = await requireRole("ADMIN");
  const id = z.guid().safeParse(fd.get("mrp_id"));
  const active = fd.get("active") === "1";
  if (!id.success) back("/admin/mrps", "err", "MRP not found.");
  const m = await prisma.mrp.findUnique({ where: { mrp_id: id.data } });
  if (!m) back("/admin/mrps", "err", "MRP not found.");
  const path = `/admin/mrps/${m.mrp_code}`;
  if (!active) {
    const today = todayDate();
    const open = await prisma.mrp_vendor_assignment.count({ where: { mrp_id: m.mrp_id, status: "ACTIVE", OR: [{ effective_to: null }, { effective_to: { gte: today } }] } });
    if (open) back(path, "err", `Hand over the ${open} assigned vendors to another MRP before deactivating.`);
  }
  await prisma.$transaction([
    prisma.mrp.update({ where: { mrp_id: m.mrp_id }, data: { is_active: active } }),
    prisma.app_user.update({ where: { user_id: m.user_id }, data: { account_status: active ? "ACTIVE" : "INACTIVE", failed_login_count: 0, updated_at: new Date() } }),
  ]);
  await audit(s, "MRP_MGMT", active ? "ACTIVATE_MRP" : "DEACTIVATE_MRP", "mrp", m.mrp_id, { is_active: m.is_active }, { is_active: active }, undefined, "core");
  back(path, "ok", active ? "MRP activated." : "MRP deactivated and the sign-in disabled.");
}

/**
 * Moves vendors to another MRP from today: the current assignment ends
 * yesterday (or is withdrawn if it started today) and a new one starts today.
 * With mode=handover every vendor of the source MRP moves and the source is
 * marked as handed over.
 */
export async function moveVendors(fd: FormData) {
  const s = await requireRole("ADMIN");
  const from = z.guid().safeParse(fd.get("from_mrp_id"));
  const to = z.guid().safeParse(fd.get("to_mrp_id"));
  const handover = fd.get("mode") === "handover";
  const reason = str(fd, "reason").trim().slice(0, 300);
  if (!from.success) back("/admin/mrps", "err", "MRP not found.");
  const src = await prisma.mrp.findUnique({ where: { mrp_id: from.data } });
  if (!src) back("/admin/mrps", "err", "MRP not found.");
  const path = `/admin/mrps/${src.mrp_code}`;
  if (!to.success) back(path, "err", "Choose the MRP who takes over.");
  if (to.data === src.mrp_id) back(path, "err", "Choose a different MRP.");
  const dst = await prisma.mrp.findUnique({ where: { mrp_id: to.data } });
  if (!dst || !dst.is_active) back(path, "err", "The receiving MRP must be active.");
  if (!reason) back(path, "err", "Enter a reason for the move.");

  const today = todayDate();
  const yesterday = new Date(today.getTime() - DAY);
  const owned = await prisma.mrp_vendor_assignment.findMany({
    where: { mrp_id: src.mrp_id, status: "ACTIVE", effective_from: { lte: today }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] },
    include: { vendor: { select: { vendor_code: true } } },
  });
  const picked = handover ? owned : owned.filter((a) => fd.getAll("vendor_id").includes(a.vendor_id));
  if (!picked.length) back(path, "err", "Tick at least one vendor to move.");

  const vendorIds = picked.map((a) => a.vendor_id);
  const open = await currentAssignments(vendorIds);
  const stamp = businessToday().replaceAll("-", "");
  await prisma.$transaction(async (tx) => {
    for (const a of open) {
      if (a.effective_from < today) await tx.mrp_vendor_assignment.update({ where: { assignment_id: a.assignment_id }, data: { effective_to: yesterday } });
      else await tx.mrp_vendor_assignment.update({ where: { assignment_id: a.assignment_id }, data: { status: "INACTIVE" } });
    }
    for (const a of picked) {
      let code = `AS-${a.vendor.vendor_code}-${stamp}`;
      for (let i = 2; await tx.mrp_vendor_assignment.findUnique({ where: { assignment_code: code } }); i++) code = `AS-${a.vendor.vendor_code}-${stamp}-${i}`;
      await tx.mrp_vendor_assignment.create({ data: { assignment_code: code, mrp_id: dst.mrp_id, vendor_id: a.vendor_id, effective_from: today, status: "ACTIVE", assigned_by: s.loginId, reason } });
    }
    if (handover) await tx.mrp.update({ where: { mrp_id: src.mrp_id }, data: { handover_status: "COMPLETED", handover_to_mrp_id: dst.mrp_id } });
  });
  await audit(s, "MRP_MGMT", handover ? "MRP_HANDOVER" : "MOVE_VENDORS", "mrp_vendor_assignment", src.mrp_id,
    { mrp: src.mrp_code, vendors: picked.map((a) => a.vendor.vendor_code) }, { mrp: dst.mrp_code, vendors: picked.map((a) => a.vendor.vendor_code) }, reason, "core");
  back(path, "ok", `${picked.length} vendor${picked.length === 1 ? "" : "s"} moved to ${dst.mrp_code} (${dst.mrp_name}) from today.`);
}

/** Assigns vendors that no MRP looks after today to this MRP. */
export async function assignVendors(fd: FormData) {
  const s = await requireRole("ADMIN");
  const id = z.guid().safeParse(fd.get("mrp_id"));
  if (!id.success) back("/admin/mrps", "err", "MRP not found.");
  const m = await prisma.mrp.findUnique({ where: { mrp_id: id.data } });
  if (!m) back("/admin/mrps", "err", "MRP not found.");
  const path = `/admin/mrps/${m.mrp_code}`;
  if (!m.is_active) back(path, "err", "Activate this MRP first.");
  const ids = fd.getAll("vendor_id").map(String).filter((v) => z.guid().safeParse(v).success);
  if (!ids.length) back(path, "err", "Tick at least one vendor to assign.");
  const taken = new Set((await currentAssignments(ids)).map((a) => a.vendor_id));
  const vendors = await prisma.vendor.findMany({ where: { vendor_id: { in: ids.filter((v) => !taken.has(v)) } }, select: { vendor_id: true, vendor_code: true } });
  if (!vendors.length) back(path, "err", "Those vendors already have an MRP. Use Move vendors on their MRP instead.");
  const today = todayDate();
  const stamp = businessToday().replaceAll("-", "");
  const reason = str(fd, "reason").trim().slice(0, 300) || "New assignment";
  await prisma.$transaction(async (tx) => {
    for (const v of vendors) {
      let code = `AS-${v.vendor_code}-${stamp}`;
      for (let i = 2; await tx.mrp_vendor_assignment.findUnique({ where: { assignment_code: code } }); i++) code = `AS-${v.vendor_code}-${stamp}-${i}`;
      await tx.mrp_vendor_assignment.create({ data: { assignment_code: code, mrp_id: m.mrp_id, vendor_id: v.vendor_id, effective_from: today, status: "ACTIVE", assigned_by: s.loginId, reason } });
    }
  });
  await audit(s, "MRP_MGMT", "ASSIGN_VENDORS", "mrp_vendor_assignment", m.mrp_id, undefined, { mrp: m.mrp_code, vendors: vendors.map((v) => v.vendor_code) }, reason, "core");
  back(path, "ok", `${vendors.length} vendor${vendors.length === 1 ? "" : "s"} assigned to ${m.mrp_code}.`);
}

// ---------------------------------------------------------------- settings

const LOCKED_SETTINGS = new Set(["schema.version"]);

export async function updateSetting(fd: FormData) {
  const s = await requireRole("ADMIN");
  const key = str(fd, "key");
  const raw = str(fd, "value").trim();
  const reason = str(fd, "reason").trim().slice(0, 300);
  const row = await prisma.system_setting.findUnique({ where: { setting_key: key } });
  if (!row) back("/admin/settings", "err", "Setting not found.");
  if (LOCKED_SETTINGS.has(key)) back("/admin/settings", "err", `${key} is maintained by the database scripts and cannot be edited here.`);
  if (!reason) back("/admin/settings", "err", "Enter a reason for the change.");
  const old = row.setting_value;
  let value: unknown;
  if (typeof old === "number") {
    value = Number(raw);
    if (!raw || !Number.isFinite(value as number) || (value as number) < 0) back("/admin/settings", "err", `${key} must be a number of 0 or more.`);
  } else if (typeof old === "boolean") {
    if (raw !== "true" && raw !== "false") back("/admin/settings", "err", `${key} must be true or false.`);
    value = raw === "true";
  } else if (typeof old === "string") {
    if (!raw) back("/admin/settings", "err", `${key} cannot be empty.`);
    if (/time$/.test(key) && !/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) back("/admin/settings", "err", `${key} must be a time like 18:00.`);
    value = raw;
  } else {
    // Objects, arrays and unset values are edited as JSON. An unset time takes a plain HH:MM.
    if (old === null && /time$/.test(key) && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) value = raw;
    else {
      try { value = raw === "" ? null : JSON.parse(raw); } catch { back("/admin/settings", "err", `${key} must be valid JSON.`); }
    }
  }
  if (JSON.stringify(value) === JSON.stringify(old)) back("/admin/settings", "ok", "No change.");
  const json = value === null ? null : JSON.stringify(value);
  await prisma.$transaction([
    prisma.$executeRaw`UPDATE security.system_setting SET setting_value = ${json}::jsonb, updated_by = ${s.userId}::uuid, updated_at = now() WHERE setting_id = ${row.setting_id}::uuid`,
    prisma.$executeRaw`INSERT INTO security.system_setting_history (setting_id, old_value, new_value, changed_by, reason) VALUES (${row.setting_id}::uuid, ${old === null ? null : JSON.stringify(old)}::jsonb, ${json ?? "null"}::jsonb, ${s.userId}::uuid, ${reason})`,
  ]);
  await audit(s, "SETTINGS", "UPDATE_SETTING", "system_setting", row.setting_id, { [key]: old }, { [key]: value }, reason);
  back("/admin/settings", "ok", `${key} updated.`);
}
