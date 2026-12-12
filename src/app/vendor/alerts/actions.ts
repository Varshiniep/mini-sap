"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";

export async function markRead(fd: FormData) {
  const s = await requireRole("VENDOR");
  const id = String(fd.get("id") ?? "");
  // Only the signed-in user's own notifications, and only read_at changes.
  await prisma.notification.updateMany({
    where: { user_id: s.userId, read_at: null, ...(id === "all" ? {} : { notification_id: id }) },
    data: { read_at: new Date() },
  });
  revalidatePath("/vendor", "layout");
}
