"use server";

import bcrypt from "bcryptjs";
import { requireSession } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { getSetting } from "@/lib/settings";

export type PasswordState = { ok?: string; error?: string } | undefined;

/** Signed-in user changes their own password (needed after an admin reset). */
export async function changeOwnPassword(_prev: PasswordState, fd: FormData): Promise<PasswordState> {
  const s = await requireSession();
  const current = String(fd.get("current") ?? "");
  const next = String(fd.get("next") ?? "");
  const confirm = String(fd.get("confirm") ?? "");
  const u = await prisma.app_user.findUnique({ where: { user_id: s.userId } });
  if (!u?.password_hash || !(await bcrypt.compare(current, u.password_hash))) return { error: "The current password is not correct." };
  const min = Number(await getSetting("password.min_length", 8));
  if (next.length < min) return { error: `The new password must be at least ${min} characters.` };
  if (next.length > 72) return { error: "The new password must be at most 72 characters." };
  if (!/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) return { error: "The new password must contain letters and numbers." };
  if (next !== confirm) return { error: "The two new passwords do not match." };
  if (next === current) return { error: "Choose a password different from the current one." };
  await prisma.app_user.update({ where: { user_id: u.user_id }, data: { password_hash: await bcrypt.hash(next, 10), password_reset_required: false, updated_at: new Date() } });
  await writeAudit({ userId: s.userId, role: s.role, portal: s.role, module: "AUTH", action: "CHANGE_PASSWORD", entityTable: "app_user", entityId: u.user_id });
  return { ok: "Password changed." };
}
