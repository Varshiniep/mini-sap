"use server";

import { z } from "zod";
import bcrypt from "bcryptjs";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { createSession, deleteSession, readSession } from "@/lib/session";
import { getSetting } from "@/lib/settings";
import { PORTALS, isPortalRole, type PortalRole } from "@/lib/portals";
import { writeAudit } from "@/lib/audit";

const LoginSchema = z.object({
  loginId: z.string().trim().min(1, { error: "Enter your user ID." }).max(50),
  password: z.string().min(1, { error: "Enter your password." }),
});

export type LoginState = { error?: string; fieldErrors?: Record<string, string[]> } | undefined;

// Role precedence if a user ever holds more than one active role.
const ROLE_ORDER: PortalRole[] = ["ADMIN", "CHIEF_MRP", "MRP", "VENDOR"];

async function clientIp() {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  // inet column: only pass something that looks like an IP.
  return ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}

async function recordAttempt(loginId: string, userId: string | null, ok: boolean, reason?: string) {
  const ip = await clientIp();
  await prisma.$executeRaw`
    INSERT INTO security.login_history (user_id, login_id_entered, is_success, failure_reason, ip_address)
    VALUES (${userId}::uuid, ${loginId}, ${ok}, ${reason ?? null}, ${ip}::inet)`;
}

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = LoginSchema.safeParse({
    loginId: formData.get("loginId"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };

  const { loginId, password } = parsed.data;
  const generic = "Invalid user ID or password.";

  const user = await prisma.app_user.findUnique({ where: { login_id: loginId } });
  if (!user) {
    await recordAttempt(loginId, null, false, "UNKNOWN_USER");
    return { error: generic };
  }
  if (user.account_status === "LOCKED") {
    await recordAttempt(loginId, user.user_id, false, "LOCKED");
    return { error: "This account is locked. Contact the administrator to unlock it." };
  }
  if (user.account_status !== "ACTIVE") {
    await recordAttempt(loginId, user.user_id, false, "INACTIVE");
    return { error: "This account is inactive." };
  }

  const ok = !!user.password_hash && user.password_hash.startsWith("$2") &&
    (await bcrypt.compare(password, user.password_hash));

  if (!ok) {
    const maxFailed = Number(await getSetting("auth.max_failed_logins", 5));
    const failed = user.failed_login_count + 1;
    const lock = failed >= maxFailed;
    await prisma.app_user.update({
      where: { user_id: user.user_id },
      data: { failed_login_count: failed, account_status: lock ? "LOCKED" : user.account_status, updated_at: new Date() },
    });
    await recordAttempt(loginId, user.user_id, false, lock ? "BAD_PASSWORD_LOCKED" : "BAD_PASSWORD");
    if (lock) {
      await writeAudit({ userId: user.user_id, action: "ACCOUNT_LOCKED", module: "AUTH", entityTable: "app_user", entityId: user.user_id, reason: `Locked after ${failed} failed logins` });
      return { error: "Too many failed attempts. The account is now locked." };
    }
    return { error: generic };
  }

  const today = new Date();
  const roles = await prisma.user_role.findMany({
    where: {
      user_id: user.user_id,
      effective_from: { lte: today },
      OR: [{ effective_to: null }, { effective_to: { gte: today } }],
      role: { is_active: true },
    },
    include: { role: true },
  });
  const codes = roles.map((r) => r.role.role_code).filter(isPortalRole);
  const role = ROLE_ORDER.find((r) => codes.includes(r));
  if (!role) {
    await recordAttempt(loginId, user.user_id, false, "NO_ROLE");
    return { error: "No active role is assigned to this account." };
  }

  const mrp = role === "MRP" ? await prisma.mrp.findUnique({ where: { user_id: user.user_id } }) : null;

  await prisma.app_user.update({
    where: { user_id: user.user_id },
    data: { failed_login_count: 0, last_login_at: new Date() },
  });
  await recordAttempt(loginId, user.user_id, true);

  const timeout = Number(await getSetting("session.timeout_minutes", 30));
  await createSession(
    {
      userId: user.user_id,
      loginId: user.login_id,
      fullName: user.full_name,
      role,
      vendorId: role === "VENDOR" ? user.vendor_id : null,
      mrpId: mrp?.mrp_id ?? null,
    },
    timeout,
  );
  // After an admin password reset, send the user straight to the change-password form.
  redirect(user.password_reset_required ? `${PORTALS[role].base}/profile` : PORTALS[role].base);
}

export async function logout() {
  const s = await readSession();
  await deleteSession();
  if (s) await writeAudit({ userId: s.userId, role: s.role, action: "LOGOUT", module: "AUTH" });
  redirect("/login");
}
