"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";

/** Marks the signed-in MRP / Chief MRP user's own notifications as read (never anyone else's). */
export async function markAlertRead(fd: FormData) {
  const s = await requireRole("MRP", "CHIEF_MRP");
  const id = String(fd.get("id") ?? "");
  await prisma.notification.updateMany({
    where: { user_id: s.userId, read_at: null, ...(id === "all" ? {} : { notification_id: id }) },
    data: { read_at: new Date() },
  });
  revalidatePath(s.role === "MRP" ? "/mrp" : "/chief", "layout");
}
