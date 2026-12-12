import "server-only";
import { prisma } from "@/lib/db";

// Reads a value from security.system_setting. Business values that are still
// pending HMIL approval (e.g. rolling_plan.t01_start_time) are stored as JSON
// null there; callers must treat null as "not configured" and never invent one.
export async function getSetting<T = unknown>(key: string, fallback: T): Promise<T> {
  const row = await prisma.system_setting.findUnique({ where: { setting_key: key } });
  if (!row || row.setting_value === null) return fallback;
  return row.setting_value as T;
}

export async function getAllSettings() {
  return prisma.system_setting.findMany({ orderBy: [{ category: "asc" }, { setting_key: "asc" }] });
}
